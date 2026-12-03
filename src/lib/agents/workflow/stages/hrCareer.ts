import "server-only";
import { HrInterviewSchema } from "@/lib/agents/schemas";
import { isOnLeave, type HrRisk } from "@/lib/agents/condition";
import { GRADE_TABLE, POSITION_TITLES, REVIEW_CYCLE_DAYS, evaluateEmployees, promotionCheck, promotionSalary, salaryOf, type PromotionCheck } from "@/lib/agents/career";
import {
  CARE_INTERVIEW_DELTA,
  MAX_CARE_INTERVIEWS,
  MAX_PROMOTION_INTERVIEWS,
  interviewPrompt,
  normalizeInterview,
  promotionApproval,
  salaryReviewApproval,
  type InterviewSubject,
} from "@/lib/agents/prompts/hr-interview";
import { isSupportRole } from "@/lib/agents/roles";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { adjustCondition } from "@/lib/services/condition";
import { isMissingTableError } from "@/lib/services/reviews";
import { errorMessage } from "@/lib/ai/errors";
import { toJson } from "@/lib/supabase/json";
import type { Tables } from "@/lib/supabase/database.types";
import type { Position } from "@/lib/types/domain";
import { daysAgoIso } from "@/lib/time";
import type { WorkflowContext } from "../context";

type Hr = NonNullable<ReturnType<WorkflowContext["byRole"]>>;
type EmployeeRow = Tables<"aio_employees">;

const DAY = 86_400_000;

/** 면담 1회: AI 로 대화를 쓰고 aio_hr_interviews 에 남긴다 */
async function interview(ctx: WorkflowContext, hr: Hr, employeeId: string, kind: "promotion" | "care", prompt: string) {
  const { output } = await hr.run({
    purpose: kind === "promotion" ? "hr_promotion_interview" : "hr_care_interview",
    schema: HrInterviewSchema,
    schemaName: "hr_interview",
    include: ["company"],
    reasoningEffort: "low",
    taskPrompt: prompt,
  });
  const result = normalizeInterview(kind, output);
  const { error } = await ctx.db.from("aio_hr_interviews").insert({
    company_id: ctx.company.id,
    employee_id: employeeId,
    interviewer_id: hr.id,
    kind,
    summary: result.summary,
    concern: result.concern,
    hr_opinion: result.hr_opinion,
    recommendation: result.recommendation,
    transcript: toJson(result.dialogue),
  });
  if (error) throw new Error(error.message);
  return result;
}

function subjectOf(e: EmployeeRow, extra: { overtimes7d: number; activeWarnings: number }): InterviewSubject {
  return {
    name: e.name,
    title: roleTitleOf(e),
    position: e.position,
    personality: e.personality,
    stamina: e.stamina,
    morale: e.morale,
    overall: Number(e.performance_score),
    salary: salaryOf(e),
    ...extra,
  };
}

/**
 * 주간 인사 보고서 직후: 퇴사 · 번아웃 위험 직원과 고충 면담 (최대 MAX_CARE_INTERVIEWS 명).
 * 면담을 받으면 사기가 조금 오른다.
 */
export async function careInterviews(ctx: WorkflowContext, hr: Hr, risks: HrRisk[], extras: Map<string, { overtimes7d: number; activeWarnings: number }>) {
  const urgent = risks.filter((r) => r.kind === "resign" || r.kind === "burnout");
  const ids = [...new Set(urgent.map((r) => r.employee_id))].filter(Boolean);
  if (!ids.length) return;
  const { error: probe } = await ctx.db.from("aio_hr_interviews").select("id").limit(1);
  if (isMissingTableError(probe)) return; // 마이그레이션 전
  const { data: rows } = await ctx.db.from("aio_employees").select("*").eq("company_id", ctx.company.id).in("id", ids).eq("is_active", true);
  const targets = (rows ?? [])
    .filter((e) => !isOnLeave(e.leave_until, ctx.today))
    .sort((a, b) => a.morale + a.stamina - (b.morale + b.stamina))
    .slice(0, MAX_CARE_INTERVIEWS);

  for (const e of targets) {
    try {
      const notes = urgent.filter((r) => r.employee_id === e.id).map((r) => r.detail);
      const result = await interview(ctx, hr, e.id, "care", interviewPrompt({ kind: "care", subject: subjectOf(e, extras.get(e.id) ?? { overtimes7d: 0, activeWarnings: 0 }), riskNotes: notes }));
      await adjustCondition(ctx.db, ctx.company.id, [{ employeeId: e.id, delta: CARE_INTERVIEW_DELTA }]);
      ctx.log(`🗣️ ${hr.name} ↔ ${e.name} 고충 면담${result.concern ? ` — "${result.concern}"` : ""}`);
    } catch (err) {
      ctx.log(`🗣️ ${e.name} 고충 면담 실패 (${errorMessage(err)})`);
    }
  }
}

/**
 * 정기 평가 (REVIEW_CYCLE_DAYS 마다):
 *  1) 등급(S~D) · 연봉 조정안 → aio_hr_evaluations + CEO 결재 1건 (type 'budget')
 *     등급 피드백은 바로 사기에 반영된다.
 *  2) 승진 요건표를 모두 채운 직원과 승진 심사 면담 → 승진 결재 (type 'promotion')
 */
export async function careerReview(ctx: WorkflowContext, hr: Hr) {
  const { data: last, error: lastError } = await ctx.db.from("aio_hr_evaluations").select("created_at").eq("company_id", ctx.company.id).order("created_at", { ascending: false }).limit(1);
  if (isMissingTableError(lastError)) return; // 마이그레이션 전
  if (last?.[0] && last[0].created_at > daysAgoIso(REVIEW_CYCLE_DAYS - 0.5)) return;

  const since = daysAgoIso(30);
  const [{ data: rows }, { data: tasks }, { data: warnings }, { data: overtimes }, { data: pending }] = await Promise.all([
    ctx.db.from("aio_employees").select("*").eq("company_id", ctx.company.id).eq("is_active", true),
    ctx.db.from("aio_tasks").select("assigned_employee, status").eq("company_id", ctx.company.id).gte("created_at", since),
    ctx.db.from("aio_employee_warnings").select("employee_id").eq("company_id", ctx.company.id).is("revoked_at", null),
    ctx.db.from("aio_task_results").select("employee_id, created_at").eq("company_id", ctx.company.id).eq("stage", "overtime").gte("created_at", daysAgoIso(7)),
    ctx.db.from("aio_hr_proposals").select("employee_id").eq("company_id", ctx.company.id).eq("kind", "promotion").eq("status", "pending"),
  ]);
  const workers = (rows ?? []).filter((r) => !isSupportRole(r.role));
  if (!workers.length) return;

  const stats = (id: string) => {
    const mine = (tasks ?? []).filter((t) => t.assigned_employee === id);
    return {
      finished: mine.filter((t) => ["DONE", "FAILED", "REJECTED", "APPROVED"].includes(t.status)).length,
      completed: mine.filter((t) => t.status === "DONE" || t.status === "APPROVED").length,
      activeWarnings: (warnings ?? []).filter((w) => w.employee_id === id).length,
      overtimes7d: new Set((overtimes ?? []).filter((o) => o.employee_id === id).map((o) => o.created_at.slice(0, 10))).size,
    };
  };

  // 1) 정기 평가
  const results = evaluateEmployees(
    workers.map((e) => {
      const s = stats(e.id);
      return {
        id: e.id,
        name: e.name,
        position: e.position,
        salary: salaryOf(e),
        overall: Number(e.performance_score),
        activeWarnings: s.activeWarnings,
        finishedTasks: s.finished,
        tenureDays: (Date.now() - new Date(e.hired_at).getTime()) / DAY,
      };
    }),
  );
  const { data: evaluation, error } = await ctx.db
    .from("aio_hr_evaluations")
    .insert({ company_id: ctx.company.id, run_id: ctx.run.id, author_id: hr.id, results: toJson(results) })
    .select("id")
    .single();
  if (error || !evaluation) throw new Error(error?.message ?? "평가 저장 실패");

  await adjustCondition(
    ctx.db,
    ctx.company.id,
    results.flatMap((r) => {
      const g = r.grade ? GRADE_TABLE.find((t) => t.grade === r.grade)! : null;
      return g ? [{ employeeId: r.employee_id, delta: { stamina: 0, morale: g.morale, reason: `정기 평가 ${g.grade}등급` } }] : [];
    }),
  );

  const body = salaryReviewApproval(results);
  if (body) {
    const adjustments = results
      .filter((r) => r.grade && r.salary_after > r.salary_before)
      .map((r) => ({ employee_id: r.employee_id, position: r.position, grade: r.grade, salary_before: r.salary_before, salary_after: r.salary_after }));
    const { data: proposal } = await ctx.db
      .from("aio_hr_proposals")
      .insert({ company_id: ctx.company.id, kind: "salary", title: body.title, reason: body.summary, payload: toJson({ evaluation_id: evaluation.id, adjustments }) })
      .select("id")
      .single();
    if (proposal) {
      await ctx.db.from("aio_approvals").insert({
        company_id: ctx.company.id,
        run_id: ctx.run.id,
        title: body.title.slice(0, 200),
        type: "budget",
        summary: body.summary,
        reason: body.reason,
        impact: body.impact,
        recommendation: "승인",
        cost: body.cost,
        employee_id: hr.id,
        related_entity_type: "hr_proposal",
        related_entity_id: proposal.id,
      });
    }
  }
  const graded = results.filter((r) => r.grade);
  ctx.log(`📊 ${hr.name}: 정기 평가 — ${graded.length}명 평가 (${graded.map((r) => `${r.name} ${r.grade}`).join(", ") || "대상 없음"})${body ? ", 연봉 조정안 결재 요청" : ""}`);

  // 2) 승진 심사
  const waiting = new Set((pending ?? []).map((p) => p.employee_id));
  const candidates: { e: EmployeeRow; check: PromotionCheck; s: ReturnType<typeof stats> }[] = [];
  for (const e of workers) {
    if (waiting.has(e.id) || isOnLeave(e.leave_until, ctx.today)) continue;
    const s = stats(e.id);
    const check = promotionCheck(e.position, {
      daysInPosition: (Date.now() - new Date(e.position_since ?? e.hired_at).getTime()) / DAY,
      overall: Number(e.performance_score),
      approvalRate: Number(e.approval_rate),
      accuracy: Number(e.accuracy_score),
      completedTasks: s.completed,
      activeWarnings: s.activeWarnings,
    });
    if (check.eligible && check.next) candidates.push({ e, check, s });
  }
  candidates.sort((a, b) => Number(b.e.performance_score) - Number(a.e.performance_score));

  for (const { e, check, s } of candidates.slice(0, MAX_PROMOTION_INTERVIEWS)) {
    try {
      const result = await interview(ctx, hr, e.id, "promotion", interviewPrompt({ kind: "promotion", subject: subjectOf(e, s), check }));
      const next = check.next as Position;
      const before = salaryOf(e);
      const approval = promotionApproval({ name: e.name, position: e.position, next, salaryBefore: before, salaryAfter: promotionSalary(before, next), check, interview: result });
      const { data: proposal } = await ctx.db
        .from("aio_hr_proposals")
        .insert({ company_id: ctx.company.id, kind: "promotion", employee_id: e.id, title: approval.title.slice(0, 120), reason: approval.summary, payload: toJson({ from: e.position, to: next }) })
        .select("id")
        .single();
      if (!proposal) continue;
      await ctx.db.from("aio_approvals").insert({
        company_id: ctx.company.id,
        run_id: ctx.run.id,
        title: approval.title.slice(0, 200),
        type: "promotion",
        summary: approval.summary,
        reason: approval.reason,
        impact: approval.impact,
        recommendation: approval.recommendation,
        cost: approval.cost,
        employee_id: hr.id,
        related_entity_type: "hr_proposal",
        related_entity_id: proposal.id,
      });
      ctx.log(`🎖️ ${hr.name} ↔ ${e.name} 승진 심사 면담 → ${POSITION_TITLES[next]} 승진 결재 요청 (${result.recommendation === "hold" ? "신중 검토" : "추천"})`);
    } catch (err) {
      ctx.log(`🎖️ ${e.name} 승진 심사 면담 실패 (${errorMessage(err)})`);
    }
  }
  if (candidates.length > MAX_PROMOTION_INTERVIEWS) ctx.log(`🎖️ 승진 대상 ${candidates.length - MAX_PROMOTION_INTERVIEWS}명은 다음 정기 평가에서 면담해요.`);
}
