import "server-only";
import { HrReportSchema } from "@/lib/agents/schemas";
import { CONDITION_DELTAS, endOfDayVerdict, findHrRisks, isOnLeave, nextWorkday } from "@/lib/agents/condition";
import { HR_REPORT_INTERVAL_DAYS, hrProposalApproval, hrReportPrompt, planHrProposals, type HrEmployeeLine } from "@/lib/agents/prompts/hr";
import { EVENT_CATALOG, isEventKind } from "@/lib/agents/prompts/company-event";
import { isSupportRole } from "@/lib/agents/roles";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { adjustCondition } from "@/lib/services/condition";
import { dismissEmployee } from "@/lib/services/discipline";
import { earnWelfarePoints } from "@/lib/services/hr";
import { loadAffinities } from "@/lib/services/relationships";
import { isMissingTableError } from "@/lib/services/reviews";
import { errorMessage } from "@/lib/ai/errors";
import { toJson } from "@/lib/supabase/json";
import { daysAgoIso } from "@/lib/time";
import type { WorkflowContext } from "../context";
import { careInterviews, careerReview } from "./hrCareer";

/** 업무일 하나를 마칠 때 쌓이는 복지 포인트 */
export const WELFARE_POINTS_PER_DAY = 10;

/**
 * 인사 정리 단계 (하루의 마지막).
 *  1) 연차 중인 직원 회복 → 하루 마무리 판정 (사기 바닥 → 자진 퇴사, 체력 바닥 → 다음 근무일 번아웃 연차)
 *  2) 복지 포인트 적립
 *  3) 인사팀장이 있으면 주 1회 인사 보고서 + 연차 · 행사 제안을 CEO 결재로 + 위험 직원 고충 면담
 *  4) 인사팀장이 있으면 14일마다 정기 평가(등급 · 연봉 조정안) + 승진 요건 충족자 면담 → 승진 결재
 */
export async function hrReviewStage(ctx: WorkflowContext) {
  const { data: people, error } = await ctx.db
    .from("aio_employees")
    .select("id, name, role, custom_role, stamina, morale, leave_until")
    .eq("company_id", ctx.company.id)
    .eq("is_active", true);
  if (error) {
    ctx.log("인사 정리는 DB 업데이트가 필요해 건너뜁니다 (supabase/migrations/20261202000020_hr_welfare.sql).");
    return;
  }
  const { data: settings } = await ctx.db.from("aio_company_settings").select("workdays").eq("company_id", ctx.company.id).maybeSingle();
  const tomorrow = nextWorkday(ctx.today, settings?.workdays ?? []);

  // 1) 연차 회복 + 하루 마무리 판정
  const resting = (people ?? []).filter((p) => isOnLeave(p.leave_until, ctx.today));
  const after = await adjustCondition(
    ctx.db,
    ctx.company.id,
    resting.map((p) => ({ employeeId: p.id, delta: CONDITION_DELTAS.leaveDay })),
  );
  if (resting.length) ctx.log(`🏖️ ${resting.map((p) => p.name).join(", ")} 님이 연차로 푹 쉬었어요.`);

  for (const p of people ?? []) {
    if (p.role === "chief_of_staff") continue; // 비서실장은 업무 사이클의 중심이라 판정하지 않는다
    const c = after?.get(p.id) ?? { stamina: p.stamina, morale: p.morale };
    const verdict = endOfDayVerdict(c);
    if (verdict === "resign") {
      if (await dismissEmployee(ctx.db, ctx.company.id, p.id, `자진 퇴사 (사기 ${c.morale} — 의욕 바닥)`, { resigned: true })) {
        ctx.log(`📦 ${p.name} 님이 사기가 바닥나 스스로 퇴사했어요.`);
      }
    } else if (verdict === "burnout" && !isOnLeave(p.leave_until, tomorrow)) {
      await ctx.db.from("aio_employees").update({ leave_until: tomorrow, leave_reason: `번아웃 연차 (체력 ${c.stamina})` }).eq("id", p.id).eq("company_id", ctx.company.id);
      ctx.log(`🪫 ${p.name} 님이 번아웃으로 ${tomorrow} 에 연차를 써요.`);
    }
  }

  // 2) 복지 포인트
  const points = await earnWelfarePoints(ctx.db, ctx.company.id, WELFARE_POINTS_PER_DAY);
  if (points !== null) ctx.log(`🎁 복지 포인트 +${WELFARE_POINTS_PER_DAY} (보유 ${points}점)`);

  const hr = ctx.byRole("hr_manager");
  if (!hr) return;

  // 3) 주간 인사 보고서 (+ 위험 직원 고충 면담)
  const { data: last, error: lastError } = await ctx.db.from("aio_hr_reports").select("created_at").eq("company_id", ctx.company.id).order("created_at", { ascending: false }).limit(1);
  const reportDue = !isMissingTableError(lastError) && !(last?.[0] && last[0].created_at > daysAgoIso(HR_REPORT_INTERVAL_DAYS - 0.5));
  if (reportDue) {
    try {
      await writeHrReport(ctx, hr, points ?? 0, tomorrow);
    } catch (err) {
      ctx.log(`🤝 인사 보고서 작성 실패 (${errorMessage(err)})`);
    }
  }

  // 4) 정기 평가 · 연봉 조정 · 승진 심사 면담 (14일마다)
  try {
    await careerReview(ctx, hr);
  } catch (err) {
    ctx.log(`📊 정기 평가 실패 (${errorMessage(err)})`);
  }
  await hr.setStatus("offline", null);
}

async function writeHrReport(ctx: WorkflowContext, hr: NonNullable<ReturnType<WorkflowContext["byRole"]>>, welfarePoints: number, tomorrow: string) {
  const [{ data: rows }, { data: overtimes }, { data: warnings }, { data: events }, affinities] = await Promise.all([
    ctx.db.from("aio_employees").select("id, name, role, custom_role, stamina, morale, leave_until").eq("company_id", ctx.company.id).eq("is_active", true),
    ctx.db.from("aio_task_results").select("employee_id, created_at").eq("company_id", ctx.company.id).eq("stage", "overtime").gte("created_at", daysAgoIso(7)),
    ctx.db.from("aio_employee_warnings").select("employee_id").eq("company_id", ctx.company.id).is("revoked_at", null),
    ctx.db.from("aio_company_events").select("title, event_date, status").eq("company_id", ctx.company.id).gte("event_date", daysAgoIso(14).slice(0, 10)).order("event_date"),
    loadAffinities(ctx.db, ctx.company.id),
  ]);
  const workers = (rows ?? []).filter((r) => !isSupportRole(r.role));
  if (!workers.length) return;

  const overtimeDays = (id: string) => new Set((overtimes ?? []).filter((o) => o.employee_id === id).map((o) => o.created_at.slice(0, 10))).size;
  const lines: HrEmployeeLine[] = workers.map((r) => ({
    id: r.id,
    name: r.name,
    title: roleTitleOf(r),
    stamina: r.stamina,
    morale: r.morale,
    overtimes7d: overtimeDays(r.id),
    activeWarnings: (warnings ?? []).filter((w) => w.employee_id === r.id).length,
    onLeave: isOnLeave(r.leave_until, tomorrow),
  }));
  const conflicts = [...affinities.rows.entries()].map(([key, v]) => {
    const [a, b] = key.split("|");
    return { a, b, affinity: v.affinity };
  });
  const risks = findHrRisks({ employees: lines, conflicts });

  await hr.setStatus("writing");
  const { output } = await hr.run({
    purpose: "hr_report",
    schema: HrReportSchema,
    schemaName: "hr_report",
    include: ["company"],
    reasoningEffort: "low",
    taskPrompt: hrReportPrompt({
      employees: lines,
      risks,
      welfarePoints,
      recentEvents: (events ?? []).map((e) => `- ${e.event_date} ${e.title} (${e.status === "done" ? "열림" : e.status === "planned" ? "예정" : "취소"})`),
    }),
  });

  const { data: report, error } = await ctx.db
    .from("aio_hr_reports")
    .insert({ company_id: ctx.company.id, run_id: ctx.run.id, author_id: hr.id, summary: output.summary.trim().slice(0, 2000), risks: toJson(risks) })
    .select("id")
    .single();
  if (error || !report) throw new Error(error?.message ?? "보고서 저장 실패");

  const proposals = planHrProposals(output, lines, welfarePoints);
  for (const p of proposals) {
    const { data: row } = await ctx.db
      .from("aio_hr_proposals")
      .insert({ company_id: ctx.company.id, report_id: report.id, kind: p.kind, employee_id: p.employeeId, event_kind: p.eventKind, title: p.title, reason: p.reason })
      .select("id")
      .single();
    if (!row) continue;
    const body = hrProposalApproval(p, lines.find((l) => l.id === p.employeeId)?.name ?? null);
    await ctx.db.from("aio_approvals").insert({
      company_id: ctx.company.id,
      run_id: ctx.run.id,
      title: `[인사] ${p.title}`.slice(0, 200),
      type: "welfare",
      summary: body.summary,
      reason: p.reason,
      impact: body.impact,
      recommendation: "승인",
      cost: body.cost,
      employee_id: hr.id,
      related_entity_type: "hr_proposal",
      related_entity_id: row.id,
    });
  }
  const eventNames = proposals.filter((p) => p.eventKind && isEventKind(p.eventKind)).map((p) => EVENT_CATALOG[p.eventKind!].label);
  ctx.log(
    `🤝 ${hr.name}: 주간 인사 보고서 — 위험 ${risks.length}건, 제안 ${proposals.length}건${eventNames.length ? ` (행사: ${eventNames.join(", ")})` : ""}`,
  );
  await careInterviews(
    ctx,
    hr,
    risks,
    new Map(lines.map((l) => [l.id, { overtimes7d: l.overtimes7d, activeWarnings: l.activeWarnings }])),
  );
}
