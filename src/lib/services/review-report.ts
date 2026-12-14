import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { toJson } from "@/lib/supabase/json";
import { ReviewReportNarrativeSchema } from "@/lib/agents/schemas";
import { REPORT_VERSION, reviewReportPrompt, type ReportData, type ReportDay, type ReviewReport } from "@/lib/agents/review-report";
import { parseSnapshot, type ReviewRow } from "@/lib/services/reviews";
import { AgentEmployee } from "@/lib/agents/agent";
import { getCompanyContext } from "@/lib/tools/companyContext";
import { addDays, dateInTz } from "@/lib/time";

const RESULT_KIND: Record<string, string> = {
  research: "리서치",
  review: "검토",
  analysis: "사업 분석",
  content: "콘텐츠",
  summary: "보고",
  engineering: "기술 검토",
  design: "디자인",
  custom: "직무 결과물",
};

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

/**
 * 보고서 차트의 막대 (회사 시간대 날짜). date = 막대가 시작하는 날.
 *  - 월간 면담(기간 8일 초과): 7일씩 끊은 주 단위 막대 — 1주(1~7일) · 2주(8~14일) … 마지막은 29일~말일
 *  - 예전 주간 면담(7일): 하루 단위 막대
 * periodTo 는 기간 끝(미포함) 시각이다.
 */
export function reportDays(periodFrom: Date, periodTo: Date, timezone: string): Pick<ReportDay, "date" | "label">[] {
  const first = dateInTz(periodFrom, timezone);
  const last = dateInTz(new Date(periodTo.getTime() - 1), timezone);
  const span = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000) + 1;
  if (span <= 8) {
    return Array.from({ length: span }, (_, i) => {
      const date = addDays(first, i);
      const [, m, d] = date.split("-").map(Number);
      const weekday = WEEKDAY[new Date(`${date}T12:00:00Z`).getUTCDay()];
      return { date, label: `${weekday} ${m}/${d}` };
    });
  }
  return Array.from({ length: Math.ceil(span / 7) }, (_, i) => {
    const date = addDays(first, i * 7);
    const end = addDays(first, Math.min(i * 7 + 6, span - 1));
    const [, m, d] = date.split("-").map(Number);
    const endDay = Number(end.slice(8));
    return { date, label: `${i + 1}주 ${m}/${d}~${endDay}` };
  });
}

/** 그 날짜가 들어갈 막대 (막대 시작일 중 그 날짜 이하인 마지막 것) */
function bucketOf<T extends { date: string }>(buckets: T[], date: string): T | undefined {
  if (!buckets.length || date < buckets[0].date) return undefined;
  let hit: T | undefined;
  for (const b of buckets) if (b.date <= date) hit = b;
  return hit;
}

/** 보고서 숫자 · 차트 데이터 — 면담 스냅샷과 같은 기간의 DB 기록 */
export async function buildReportData(
  db: AdminSupabase,
  params: { companyId: string; employeeId: string; periodFrom: string; periodTo: string; timezone: string },
): Promise<ReportData> {
  const { companyId, employeeId, periodFrom, periodTo, timezone } = params;
  const [done, usage, results] = await Promise.all([
    db
      .from("aio_tasks")
      .select("completed_at")
      .eq("company_id", companyId)
      .eq("assigned_employee", employeeId)
      .in("status", ["DONE", "APPROVED"])
      .gte("completed_at", periodFrom)
      .lt("completed_at", periodTo),
    db.from("aio_ai_usage").select("estimated_cost, created_at").eq("company_id", companyId).eq("employee_id", employeeId).gte("created_at", periodFrom).lt("created_at", periodTo),
    db
      .from("aio_task_results")
      .select("stage, summary, confidence, review_status, created_at, task:task_id(title)")
      .eq("company_id", companyId)
      .eq("employee_id", employeeId)
      .gte("created_at", periodFrom)
      .lt("created_at", periodTo)
      .neq("review_status", "rejected")
      .order("confidence", { ascending: false })
      .limit(8),
  ]);

  const days = reportDays(new Date(periodFrom), new Date(periodTo), timezone).map((d) => ({ ...d, done: 0, cost: 0 }));
  for (const t of done.data ?? []) {
    const day = t.completed_at ? bucketOf(days, dateInTz(new Date(t.completed_at), timezone)) : undefined;
    if (day) day.done += 1;
  }
  for (const u of usage.data ?? []) {
    const day = bucketOf(days, dateInTz(new Date(u.created_at), timezone));
    if (day) day.cost += Number(u.estimated_cost);
  }

  return {
    days,
    deliverables: (results.data ?? []).map((r) => {
      const task = r.task as { title: string } | null;
      return {
        title: task?.title ?? RESULT_KIND[r.stage] ?? r.stage,
        kind: RESULT_KIND[r.stage] ?? r.stage,
        summary: (r.summary ?? "").slice(0, 600),
        confidence: r.confidence === null ? null : Math.round(Number(r.confidence)),
      };
    }),
  };
}

/**
 * 직원이 월간 성과 보고서를 만든다 (면담 스냅샷 기간 기준) → 면담 행에 저장.
 * report 컬럼이 없으면(마이그레이션 전) 저장 오류를 그대로 던진다 — 호출하는 쪽이 판단.
 */
export async function generateReviewReport(
  db: AdminSupabase,
  params: { companyId: string; review: Pick<ReviewRow, "id" | "employee_id" | "snapshot"> },
): Promise<ReviewReport> {
  const snapshot = parseSnapshot(params.review.snapshot);
  if (!snapshot) throw new Error("면담 성과 데이터가 없습니다.");
  const [company, { data: row, error: empError }] = await Promise.all([
    getCompanyContext(db, params.companyId),
    db.from("aio_employees").select("*").eq("id", params.review.employee_id).eq("company_id", params.companyId).single(),
  ]);
  if (empError || !row) throw new Error("직원을 찾을 수 없습니다.");
  const agent = new AgentEmployee(row, db, company, null, dateInTz(new Date(), company.timezone));

  const data = await buildReportData(db, {
    companyId: params.companyId,
    employeeId: params.review.employee_id,
    periodFrom: snapshot.periodFrom,
    periodTo: snapshot.periodTo,
    timezone: company.timezone,
  });
  const { output } = await agent.run({
    purpose: "weekly_review_report",
    schema: ReviewReportNarrativeSchema,
    schemaName: "weekly_review_report",
    taskPrompt: reviewReportPrompt({ employeeName: agent.name, snapshot, data }),
    include: ["company"],
    reasoningEffort: "low",
  });

  const report: ReviewReport = { version: REPORT_VERSION, generatedAt: new Date().toISOString(), data, narrative: output };
  const { error } = await db.from("aio_performance_reviews").update({ report: toJson(report) }).eq("id", params.review.id).eq("company_id", params.companyId);
  if (error) throw Object.assign(new Error(`보고서 저장 실패: ${error.message}`), { code: error.code });
  return report;
}
