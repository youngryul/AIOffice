import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import { AgentEmployee } from "@/lib/agents/agent";
import { POSITION_CONFIG } from "@/lib/agents/positions";
import {
  PerformanceReviewReplySchema,
  PerformanceReviewSummarySchema,
  REVIEW_EMOTIONS,
  type PerformanceReviewSummary,
} from "@/lib/agents/schemas";
import { reviewSummaryPrompt, reviewTurnPrompt, type ReviewMetrics, type ReviewSnapshot, type ReviewTranscriptMessage } from "@/lib/agents/prompts/review";
import { clamp } from "@/lib/agents/scoring";
import { ceoRequestsForSnapshot, type OpenCeoTodo } from "@/lib/services/ceo-todos";
import { getCompanyContext } from "@/lib/tools/companyContext";
import { resolveEmployeeTools } from "@/lib/tools";
import { TOOL_LABELS } from "@/lib/tools/types";
import { dateInTz, monthEnd, reviewPeriodOf } from "@/lib/time";
import type { Position } from "@/lib/types/domain";

export type ReviewRow = Tables<"aio_performance_reviews">;
export type ReviewMessageRow = Tables<"aio_review_messages">;

const DONE_TASK = ["DONE", "APPROVED"];
const OPEN_TASK = ["TODO", "WORKING", "REVIEW", "MEETING", "APPROVAL"];

/** PostgREST: 테이블이 아직 없을 때 (마이그레이션 미적용) */
export function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST205" || error.code === "42P01" || /could not find the table|does not exist/i.test(error.message ?? "");
}

function toMetrics(row: Partial<Record<keyof ReviewMetrics, number | string | null>> | null | undefined): ReviewMetrics | null {
  if (!row) return null;
  const n = (v: number | string | null | undefined) => Number(v ?? 0);
  return {
    overall: n(row.overall),
    accuracy: n(row.accuracy),
    approval_rate: n(row.approval_rate),
    useful_insight: n(row.useful_insight),
    originality: n(row.originality),
    task_completion: n(row.task_completion),
    content_performance: n(row.content_performance),
  };
}

export function parseSnapshot(json: unknown): ReviewSnapshot | null {
  if (!json || typeof json !== "object" || !("tasks" in json)) return null;
  return json as ReviewSnapshot;
}

export function parseStringList(json: unknown): string[] {
  return Array.isArray(json) ? json.filter((x): x is string => typeof x === "string") : [];
}

/**
 * 면담 시작 시점의 성과 스냅샷 (지난달 한 달 업무 + 최근 지표 + 지난 면담 약속).
 * 면담 도중 데이터가 바뀌어도 대화의 근거가 흔들리지 않도록 행에 고정 저장한다.
 */
export async function buildReviewSnapshot(
  db: AdminSupabase,
  params: { companyId: string; employeeId: string; position: Position; monthStart: string; timezone: string },
): Promise<ReviewSnapshot> {
  const { companyId, employeeId, monthStart } = params;
  // 매월 1일 면담 → 직전 한 달(1일 ~ 말일)을 돌아본다. 1일을 놓쳐 늦게 시작해도 기간은 같다
  const { from, to, month } = reviewPeriodOf(monthStart, params.timezone);
  const [py, pm] = month.split("-").map(Number);
  const periodLabel = `${py}년 ${pm}월 한 달 (${pm}/1 ~ ${pm}/${monthEnd(month).slice(8).replace(/^0/, "")})`;
  const since = from.toISOString();
  const until = to.toISOString();

  const [tasks, results, approvals, trends, opps, contents, perf, usage, lastReview, ceoRequests] = await Promise.all([
    db.from("aio_tasks").select("title, status, last_error, updated_at").eq("company_id", companyId).eq("assigned_employee", employeeId).gte("created_at", since).lt("created_at", until).order("updated_at", { ascending: false }).limit(300),
    db.from("aio_task_results").select("review_status, review_notes").eq("company_id", companyId).eq("employee_id", employeeId).gte("created_at", since).lt("created_at", until),
    db.from("aio_approvals").select("title, status, decision_note, decided_at").eq("company_id", companyId).eq("employee_id", employeeId).gte("created_at", since).lt("created_at", until).order("created_at", { ascending: false }).limit(80),
    db.from("aio_trends").select("name, current_score").eq("company_id", companyId).eq("discovered_by", employeeId).gte("last_seen_at", since).lt("last_seen_at", until).order("current_score", { ascending: false }).limit(5),
    db.from("aio_opportunities").select("title, opportunity_score").eq("company_id", companyId).eq("created_by", employeeId).gte("created_at", since).lt("created_at", until).order("opportunity_score", { ascending: false }).limit(5),
    db.from("aio_content_ideas").select("title, total_score").eq("company_id", companyId).eq("created_by", employeeId).gte("created_at", since).lt("created_at", until).order("total_score", { ascending: false }).limit(5),
    db.from("aio_employee_performance").select("*").eq("company_id", companyId).eq("employee_id", employeeId).order("period_date", { ascending: false }).limit(1).maybeSingle(),
    db.from("aio_ai_usage").select("estimated_cost").eq("company_id", companyId).eq("employee_id", employeeId).gte("created_at", since).lt("created_at", until),
    db
      .from("aio_performance_reviews")
      .select("week_start, growth_goal, action_items, snapshot")
      .eq("company_id", companyId)
      .eq("employee_id", employeeId)
      .eq("status", "completed")
      // 이번 달 면담만 빼고 가장 최근 것 (월간으로 바뀌기 전 주간 면담 기록도 이어서 본다)
      .neq("week_start", monthStart)
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle(),
    ceoRequestsForSnapshot(db, companyId, employeeId),
  ]);

  const taskRows = tasks.data ?? [];
  const resultRows = results.data ?? [];
  const approvalRows = approvals.data ?? [];
  const prevSnapshot = parseSnapshot(lastReview.data?.snapshot);

  return {
    periodFrom: since,
    periodTo: until,
    periodLabel,
    positionLabel: POSITION_CONFIG[params.position].label,
    metrics: toMetrics(perf.data),
    previousMetrics: prevSnapshot?.metrics ?? null,
    tasks: {
      total: taskRows.length,
      done: taskRows.filter((t) => DONE_TASK.includes(t.status)).length,
      failed: taskRows.filter((t) => t.status === "FAILED").length,
      rejected: taskRows.filter((t) => t.status === "REJECTED").length,
      open: taskRows.filter((t) => OPEN_TASK.includes(t.status)).length,
      recent: taskRows.slice(0, 8).map((t) => ({ title: t.title, status: t.status, error: t.last_error })),
    },
    reviewResults: {
      passed: resultRows.filter((r) => r.review_status === "passed").length,
      rejected: resultRows.filter((r) => r.review_status === "rejected").length,
      needsRevision: resultRows.filter((r) => r.review_status === "needs_revision").length,
      notes: resultRows
        .filter((r) => r.review_status !== "passed" && r.review_notes)
        .slice(0, 3)
        .map((r) => r.review_notes as string),
    },
    approvals: {
      approved: approvalRows.filter((a) => a.status === "APPROVED").length,
      rejected: approvalRows.filter((a) => a.status === "REJECTED").length,
      other: approvalRows.filter((a) => !["APPROVED", "REJECTED", "PENDING"].includes(a.status)).length,
      recent: approvalRows
        .filter((a) => a.status !== "PENDING")
        .slice(0, 5)
        .map((a) => ({ title: a.title, status: a.status, note: a.decision_note })),
    },
    outputs: {
      trends: (trends.data ?? []).map((t) => ({ name: t.name, score: Math.round(Number(t.current_score)) })),
      opportunities: (opps.data ?? []).map((o) => ({ title: o.title, score: Math.round(Number(o.opportunity_score)) })),
      contents: (contents.data ?? []).map((c) => ({ title: c.title, score: Math.round(Number(c.total_score)) })),
    },
    costUsd: (usage.data ?? []).reduce((s, u) => s + Number(u.estimated_cost), 0),
    lastReview: lastReview.data
      ? {
          weekStart: lastReview.data.week_start,
          growthGoal: lastReview.data.growth_goal,
          actionItems: parseStringList(lastReview.data.action_items),
        }
      : null,
    ceoRequests,
  };
}

async function loadAgent(db: AdminSupabase, companyId: string, employeeId: string): Promise<AgentEmployee> {
  const [company, { data: row, error }] = await Promise.all([
    getCompanyContext(db, companyId),
    db.from("aio_employees").select("*").eq("id", employeeId).eq("company_id", companyId).single(),
  ]);
  if (error || !row) throw new Error("직원을 찾을 수 없습니다.");
  return new AgentEmployee(row, db, company, null, dateInTz(new Date(), company.timezone));
}

function toTranscript(messages: Pick<ReviewMessageRow, "sender" | "content">[]): ReviewTranscriptMessage[] {
  return messages.map((m) => ({ sender: m.sender === "ceo" ? "ceo" : "employee", content: m.content }));
}

/** 직원의 다음 한 마디를 만들어 저장한다 (opening: 면담 첫 인사 + 자기 평가) */
export async function generateEmployeeTurn(
  db: AdminSupabase,
  params: { companyId: string; review: Pick<ReviewRow, "id" | "employee_id" | "snapshot">; messages: Pick<ReviewMessageRow, "sender" | "content">[]; mode: "opening" | "reply" },
): Promise<ReviewMessageRow> {
  const snapshot = parseSnapshot(params.review.snapshot);
  if (!snapshot) throw new Error("면담 성과 데이터가 없습니다.");
  const agent = await loadAgent(db, params.companyId, params.review.employee_id);

  const { output } = await agent.run({
    purpose: params.mode === "opening" ? "weekly_review_opening" : "weekly_review_reply",
    schema: PerformanceReviewReplySchema,
    schemaName: "weekly_review_reply",
    taskPrompt: reviewTurnPrompt({
      employeeName: agent.name,
      snapshot,
      messages: toTranscript(params.messages),
      mode: params.mode,
      toolLabels: resolveEmployeeTools(agent.row).map((tool) => TOOL_LABELS[tool]),
    }),
    include: ["company"],
    reasoningEffort: "low",
  });

  const emotion = (REVIEW_EMOTIONS as readonly string[]).includes(output.emotion) ? output.emotion : "neutral";
  const { data, error } = await db
    .from("aio_review_messages")
    .insert({ company_id: params.companyId, review_id: params.review.id, sender: "employee", content: output.reply.trim().slice(0, 4000), emotion })
    .select("*")
    .single();
  if (error || !data) throw new Error(`면담 대화 저장 실패: ${error?.message ?? "unknown"}`);
  return data;
}

/** 면담 결과 정리 (잘한 점 / 보완점 / 다음 주 실행 항목 / 개선 지침 / CEO 에게 요청한 일) */
export async function summarizeReview(
  db: AdminSupabase,
  params: {
    companyId: string;
    review: Pick<ReviewRow, "employee_id" | "snapshot">;
    messages: Pick<ReviewMessageRow, "sender" | "content">[];
    openTodos: OpenCeoTodo[];
  },
): Promise<PerformanceReviewSummary> {
  const snapshot = parseSnapshot(params.review.snapshot);
  if (!snapshot) throw new Error("면담 성과 데이터가 없습니다.");
  const agent = await loadAgent(db, params.companyId, params.review.employee_id);
  const { output } = await agent.run({
    purpose: "weekly_review_summary",
    schema: PerformanceReviewSummarySchema,
    schemaName: "weekly_review_summary",
    taskPrompt: reviewSummaryPrompt({ employeeName: agent.name, snapshot, messages: toTranscript(params.messages), openTodos: params.openTodos }),
    include: ["company"],
  });
  const list = (xs: string[], max: number) => xs.map((x) => x.trim()).filter(Boolean).slice(0, max);
  return {
    summary: output.summary.trim(),
    strengths: list(output.strengths, 4),
    improvements: list(output.improvements, 4),
    action_items: list(output.action_items, 5),
    growth_goal: output.growth_goal.trim(),
    coaching_note: output.coaching_note.trim().slice(0, 1500),
    employee_commitment: output.employee_commitment.trim(),
    suggested_rating: clamp(output.suggested_rating, 1, 5),
    ceo_requests: output.ceo_requests.filter((r) => r.title.trim()).slice(0, 3),
  };
}
