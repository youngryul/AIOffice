"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCompany } from "@/lib/services/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildReviewSnapshot, generateEmployeeTurn, parseStringList, summarizeReview, type ReviewMessageRow } from "@/lib/services/reviews";
import { recomputeEmployeePerformance } from "@/lib/services/performance";
import { generateReviewReport } from "@/lib/services/review-report";
import { loadOpenCeoTodos, recordReviewCeoRequests } from "@/lib/services/ceo-todos";
import { composeGrowthFocus } from "@/lib/agents/prompts/review";
import { errorMessage } from "@/lib/ai/errors";
import { dateInTz, monthEnd, monthStartInTz } from "@/lib/time";
import type { Json } from "@/lib/supabase/database.types";
import type { Position } from "@/lib/types/domain";

export interface ReviewActionState {
  error?: string;
  ok?: boolean;
  /** 면담 마무리 시 CEO 할 일로 기록된 요청 수 */
  ceoTodos?: number;
}

const Id = z.string().uuid();

/**
 * 이번 달 면담 시작 (이미 있으면 그 면담방으로 이동).
 * 최신 성과를 다시 계산해 스냅샷으로 고정하고, 직원이 먼저 인사 + 자기 평가를 한다.
 */
export async function startReview(employeeId: string) {
  if (!Id.safeParse(employeeId).success) return;
  const { companyId, settings } = await requireCompany();
  const db = createAdminClient();
  // 면담은 매월 1일 — 달마다 직원당 하나 (week_start 컬럼에 그 달 1일을 키로 저장)
  const monthStart = monthStartInTz(new Date(), settings.timezone);

  // 이번 달 안에 이미 한 면담이 있으면(월간 전환 전 주간 면담 포함) 새로 만들지 않고 그 면담으로
  const { data: existing } = await db
    .from("aio_performance_reviews")
    .select("id")
    .eq("company_id", companyId)
    .eq("employee_id", employeeId)
    .gte("week_start", monthStart)
    .lte("week_start", monthEnd(monthStart))
    .order("week_start", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) redirect(`/reviews/${existing.id}`);

  const { data: emp } = await db.from("aio_employees").select("id, position, is_active").eq("id", employeeId).eq("company_id", companyId).maybeSingle();
  if (!emp?.is_active) redirect("/reviews");

  await recomputeEmployeePerformance(db, companyId, employeeId, dateInTz(new Date(), settings.timezone));
  const snapshot = await buildReviewSnapshot(db, { companyId, employeeId, position: emp.position as Position, monthStart, timezone: settings.timezone });

  const { data: review, error } = await db
    .from("aio_performance_reviews")
    .insert({ company_id: companyId, employee_id: employeeId, week_start: monthStart, snapshot: snapshot as unknown as Json })
    .select("id, employee_id, snapshot")
    .single();
  if (error || !review) {
    // 동시에 두 번 눌러 unique(employee_id, week_start) 충돌 → 먼저 만들어진 면담으로
    const { data: again } = await db.from("aio_performance_reviews").select("id").eq("company_id", companyId).eq("employee_id", employeeId).eq("week_start", monthStart).maybeSingle();
    redirect(again ? `/reviews/${again.id}` : "/reviews");
  }

  // 첫 인사와 월간 성과 보고서를 동시에 만든다. 어느 쪽이 실패해도 면담방은 연다
  // (첫 인사 실패 → CEO 가 먼저 말을 걸면 되고, 보고서 실패 → 면담방의 "보고서 만들기" 버튼으로 다시 만든다)
  const [opening, report] = await Promise.allSettled([
    generateEmployeeTurn(db, { companyId, review, messages: [], mode: "opening" }),
    generateReviewReport(db, { companyId, review }),
  ]);
  if (opening.status === "rejected") console.error("[review] opening failed", errorMessage(opening.reason));
  if (report.status === "rejected") console.error("[review] report failed", errorMessage(report.reason));
  revalidatePath("/reviews");
  revalidatePath("/", "layout");
  redirect(`/reviews/${review.id}`);
}

async function loadOpenReview(reviewId: string, companyId: string) {
  const db = createAdminClient();
  const { data: review } = await db
    .from("aio_performance_reviews")
    .select("id, employee_id, snapshot, status, week_start")
    .eq("id", reviewId)
    .eq("company_id", companyId)
    .maybeSingle();
  return { db, review };
}

const MessageSchema = z.string().trim().min(1, "메시지를 입력하세요.").max(1000, "메시지는 1000자 이내로 입력하세요.");

/** CEO 의 한 마디 → 직원의 답변 */
export async function sendReviewMessage(
  reviewId: string,
  content: string,
): Promise<{ error: string } | { ceo: ReviewMessageRow; reply: ReviewMessageRow }> {
  const parsed = MessageSchema.safeParse(content);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "입력값 오류" };
  if (!Id.safeParse(reviewId).success) return { error: "면담을 찾을 수 없습니다." };
  const { companyId } = await requireCompany();
  const { db, review } = await loadOpenReview(reviewId, companyId);
  if (!review) return { error: "면담을 찾을 수 없습니다." };
  if (review.status !== "in_progress") return { error: "이미 마무리된 면담입니다." };

  const { data: ceo, error } = await db
    .from("aio_review_messages")
    .insert({ company_id: companyId, review_id: review.id, sender: "ceo", content: parsed.data })
    .select("*")
    .single();
  if (error || !ceo) return { error: `메시지 저장 실패: ${error?.message ?? "unknown"}` };

  const { data: messages } = await db.from("aio_review_messages").select("sender, content").eq("review_id", review.id).eq("company_id", companyId).order("created_at");
  try {
    const reply = await generateEmployeeTurn(db, { companyId, review, messages: messages ?? [], mode: "reply" });
    return { ceo, reply };
  } catch (err) {
    // 답변을 못 받으면 CEO 메시지도 되돌린다 → 화면에서 입력창에 다시 채워 재시도할 수 있게
    await db.from("aio_review_messages").delete().eq("id", ceo.id).eq("company_id", companyId);
    return { error: `답변을 받지 못했습니다: ${errorMessage(err)}` };
  }
}

/** 면담 마무리 → 잘한 점 / 보완점 / 다음 달 실행 항목 정리 */
export async function concludeReview(reviewId: string): Promise<ReviewActionState> {
  if (!Id.safeParse(reviewId).success) return { error: "면담을 찾을 수 없습니다." };
  const { companyId } = await requireCompany();
  const { db, review } = await loadOpenReview(reviewId, companyId);
  if (!review) return { error: "면담을 찾을 수 없습니다." };
  if (review.status !== "in_progress") return { ok: true };

  const { data: messages } = await db.from("aio_review_messages").select("sender, content").eq("review_id", review.id).eq("company_id", companyId).order("created_at");
  if (!(messages ?? []).some((m) => m.sender === "ceo")) return { error: "면담 대화를 먼저 나눠 주세요." };

  let ceoTodos = 0;
  try {
    const openTodos = await loadOpenCeoTodos(db, companyId);
    const s = await summarizeReview(db, { companyId, review, messages: messages ?? [], openTodos });
    const { error } = await db
      .from("aio_performance_reviews")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
        summary: s.summary,
        strengths: s.strengths,
        improvements: s.improvements,
        action_items: s.action_items,
        growth_goal: s.growth_goal,
        coaching_note: s.coaching_note,
        employee_commitment: s.employee_commitment,
        suggested_rating: s.suggested_rating,
      })
      .eq("id", review.id)
      .eq("company_id", companyId);
    if (error) return { error: `면담 결과 저장 실패: ${error.message}` };

    // 직원이 CEO 에게 요청한 일 → CEO 할 일 목록. 실패해도 면담 정리 자체는 유지한다
    if (s.ceo_requests.length) {
      try {
        ceoTodos = await recordReviewCeoRequests(db, { companyId, employeeId: review.employee_id, reviewId: review.id, requests: s.ceo_requests, openTodos });
      } catch (err) {
        console.error("[review] ceo todo record failed", errorMessage(err));
      }
    }
  } catch (err) {
    return { error: `면담 정리에 실패했습니다: ${errorMessage(err)}` };
  }
  revalidatePath(`/reviews/${review.id}`);
  revalidatePath("/reviews");
  revalidatePath("/", "layout");
  return { ok: true, ceoTodos };
}

const ApplySchema = z.object({
  rating: z.coerce.number().int().min(1, "평가 점수를 선택하세요.").max(5),
  growth_goal: z.string().trim().max(200),
  coaching_note: z.string().trim().min(1, "개선 지침을 입력하세요.").max(1500),
});

/**
 * 성장 계획 반영:
 *  - 면담 평가 → 성과 테이블 ceo_rating (종합 성과에 20% 반영)
 *  - 개선 지침 → aio_employees.growth_focus (다음 업무부터 AI 직원의 모든 프롬프트에 포함)
 */
export async function applyReviewOutcome(reviewId: string, _prev: ReviewActionState, formData: FormData): Promise<ReviewActionState> {
  if (!Id.safeParse(reviewId).success) return { error: "면담을 찾을 수 없습니다." };
  const parsed = ApplySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "입력값 오류" };
  const { companyId, settings } = await requireCompany();
  const db = createAdminClient();

  const { data: review } = await db
    .from("aio_performance_reviews")
    .select("id, employee_id, week_start, status, action_items, summary")
    .eq("id", reviewId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (!review) return { error: "면담을 찾을 수 없습니다." };
  if (review.status !== "completed") return { error: "면담을 먼저 마무리하세요." };

  const d = parsed.data;
  const now = new Date();
  const today = dateInTz(now, settings.timezone);
  const growthFocus = composeGrowthFocus({
    weekStart: review.week_start,
    growthGoal: d.growth_goal || null,
    coachingNote: d.coaching_note,
    actionItems: parseStringList(review.action_items),
  });

  const [r1, r2, r3] = await Promise.all([
    db
      .from("aio_performance_reviews")
      .update({ ceo_rating: d.rating, growth_goal: d.growth_goal || null, coaching_note: d.coaching_note, applied_at: now.toISOString() })
      .eq("id", review.id)
      .eq("company_id", companyId),
    db.from("aio_employees").update({ growth_focus: growthFocus }).eq("id", review.employee_id).eq("company_id", companyId),
    db
      .from("aio_employee_performance")
      .upsert(
        { company_id: companyId, employee_id: review.employee_id, period_date: today, ceo_rating: d.rating, notes: review.summary?.slice(0, 1000) ?? null },
        { onConflict: "employee_id,period_date" },
      ),
  ]);
  const failed = r1.error ?? r2.error ?? r3.error;
  if (failed) return { error: `반영 실패: ${failed.message}` };

  await recomputeEmployeePerformance(db, companyId, review.employee_id, today);
  revalidatePath(`/reviews/${review.id}`);
  revalidatePath("/reviews");
  revalidatePath(`/employees/${review.employee_id}`);
  return { ok: true };
}

/** 월간 성과 보고서(슬라이드) 만들기 · 다시 만들기 — 면담 스냅샷 기간의 데이터로 직원이 작성 */
export async function makeReviewReport(reviewId: string): Promise<ReviewActionState> {
  if (!Id.safeParse(reviewId).success) return { error: "면담을 찾을 수 없습니다." };
  const { companyId } = await requireCompany();
  const db = createAdminClient();
  const { data: review } = await db.from("aio_performance_reviews").select("id, employee_id, snapshot").eq("id", reviewId).eq("company_id", companyId).maybeSingle();
  if (!review) return { error: "면담을 찾을 수 없습니다." };
  try {
    await generateReviewReport(db, { companyId, review });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "PGRST204" || code === "42703") {
      return { error: "보고서 기능은 DB 업데이트가 필요해요. supabase/migrations/20261201000040_review_reports.sql 을 적용한 뒤 다시 시도하세요." };
    }
    return { error: `보고서를 만들지 못했습니다: ${errorMessage(err)}` };
  }
  revalidatePath(`/reviews/${review.id}`);
  return { ok: true };
}
