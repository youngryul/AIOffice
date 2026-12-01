import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, CheckCircle2Icon, ClipboardListIcon, ListChecksIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import { CritterAvatar } from "@/components/app/critter";
import { Badge } from "@/components/ui/badge";
import { ScoreBar } from "@/components/ui/misc";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { METRIC_LABELS, metricDelta, type ReviewMetrics, type ReviewSnapshot } from "@/lib/agents/prompts/review";
import { CEO_TODO_STATUS_META, REVIEW_PROGRESS_META, reviewProgress } from "@/lib/labels";
import type { CeoTodoStatus } from "@/lib/agents/prompts/ceo-todos";
import { requireCompany } from "@/lib/services/session";
import { parseSnapshot, parseStringList } from "@/lib/services/reviews";
import { cn, formatDate, formatDateTime, formatUsd } from "@/lib/utils";
import { OutcomeForm } from "./outcome-form";
import { ReviewChat } from "./review-chat";
import { MakeReportButton, ReportDeck } from "./report-deck";
import { parseReviewReport } from "@/lib/agents/review-report";

export const metadata: Metadata = { title: "성과 면담" };
// 직원 답변 · 면담 정리(AI 호출)가 이 페이지의 Server Action 에서 실행된다
export const maxDuration = 120;

function quickPromptsFor(s: ReviewSnapshot | null): string[] {
  const prompts = ["이번 주 가장 잘한 일은 뭐였어요?", "아쉬웠거나 막혔던 부분이 있었나요?"];
  if (s?.lastReview?.actionItems.length) prompts.push("지난주에 약속한 것들은 지켜졌나요?");
  if (s && (s.approvals.rejected > 0 || s.reviewResults.rejected > 0 || s.tasks.rejected > 0)) prompts.push("반려된 건은 왜 그렇게 됐다고 생각해요?");
  if (s && s.tasks.failed > 0) prompts.push("실패한 업무는 원인이 뭐였어요?");
  prompts.push("다음 주에는 무엇을 다르게 해볼 건가요?", "제가 도와줄 수 있는 게 있을까요?");
  return prompts;
}

function Delta({ value }: { value: number | null }) {
  if (value === null || value === 0) return null;
  return (
    <span className={cn("rounded px-1 text-[10px] font-semibold tabular-nums", value > 0 ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300")}>
      {value > 0 ? `▲${value}` : `▼${Math.abs(value)}`}
    </span>
  );
}

function SnapshotPanel({ snapshot }: { snapshot: ReviewSnapshot | null }) {
  if (!snapshot) return <p className="text-sm text-muted-foreground">성과 데이터가 없습니다.</p>;
  const s = snapshot;
  return (
    <div className="grid gap-4">
      <section className="grid gap-2.5 rounded-2xl border bg-card p-4">
        <h2 className="text-sm font-semibold">성과 지표 · 최근 30일</h2>
        {s.metrics ? (
          (Object.keys(METRIC_LABELS) as (keyof ReviewMetrics)[]).map((k) => (
            <div key={k} className="grid gap-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={k === "overall" ? "font-semibold" : undefined}>{METRIC_LABELS[k]}</span>
                <span className="flex items-center gap-1.5 tabular-nums">
                  <Delta value={metricDelta(s, k)} />
                  {Math.round(s.metrics![k])}
                </span>
              </div>
              <ScoreBar value={s.metrics![k]} />
            </div>
          ))
        ) : (
          <p className="text-xs text-muted-foreground">아직 집계된 지표가 없습니다.</p>
        )}
        {s.previousMetrics ? <p className="text-[11px] text-muted-foreground">▲▼ 는 지난 면담 대비 변화</p> : null}
      </section>

      <section className="grid gap-2 rounded-2xl border bg-card p-4 text-sm">
        <h2 className="text-sm font-semibold">지난 7일 업무</h2>
        <dl className="grid grid-cols-4 gap-1 text-center">
          {[
            ["완료", s.tasks.done, "text-emerald-600"],
            ["실패", s.tasks.failed, "text-rose-600"],
            ["반려", s.tasks.rejected, "text-amber-600"],
            ["진행", s.tasks.open, "text-muted-foreground"],
          ].map(([label, n, tone]) => (
            <div key={label as string} className="rounded-lg bg-muted/60 py-1.5">
              <dd className={cn("font-[family-name:var(--font-cute)] text-lg tabular-nums", tone as string)}>{n}</dd>
              <dt className="text-[10px] text-muted-foreground">{label}</dt>
            </div>
          ))}
        </dl>
        {s.reviewResults.passed + s.reviewResults.rejected + s.reviewResults.needsRevision > 0 ? (
          <p className="text-xs text-muted-foreground">
            팩트체크 통과 {s.reviewResults.passed} · 반려 {s.reviewResults.rejected} · 수정 {s.reviewResults.needsRevision}
          </p>
        ) : null}
        {s.approvals.approved + s.approvals.rejected + s.approvals.other > 0 ? (
          <p className="text-xs text-muted-foreground">
            CEO 결재 승인 {s.approvals.approved} · 반려 {s.approvals.rejected} · 기타 {s.approvals.other}
          </p>
        ) : null}
        {s.tasks.recent.length ? (
          <ul className="grid gap-1 text-xs">
            {s.tasks.recent.slice(0, 5).map((t, i) => (
              <li key={i} className="flex gap-1.5">
                <span className="shrink-0 text-muted-foreground">{t.status === "DONE" || t.status === "APPROVED" ? "✓" : t.status === "FAILED" || t.status === "REJECTED" ? "✗" : "·"}</span>
                <span className="line-clamp-1">{t.title}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">지난 7일 동안 배정된 업무가 없습니다.</p>
        )}
        <p className="text-[11px] text-muted-foreground">이번 주 AI 비용 {formatUsd(s.costUsd, 4)}</p>
      </section>

      <section className="grid gap-2 rounded-2xl border bg-card p-4 text-sm">
        <h2 className="text-sm font-semibold">지난 면담에서 한 약속</h2>
        {s.lastReview ? (
          <>
            <p className="text-xs text-muted-foreground">{s.lastReview.weekStart} 주간</p>
            {s.lastReview.growthGoal ? <p className="text-xs font-medium">🎯 {s.lastReview.growthGoal}</p> : null}
            <ul className="grid gap-1 text-xs">
              {s.lastReview.actionItems.map((a, i) => (
                <li key={i} className="flex gap-1.5">
                  <span aria-hidden>☐</span>
                  {a}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">첫 면담이에요. 오늘 정한 목표가 다음 주 면담의 기준이 됩니다.</p>
        )}
      </section>
    </div>
  );
}

export default async function ReviewRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, companyId } = await requireCompany();
  const { data: review } = await supabase
    .from("aio_performance_reviews")
    .select("*, employees:aio_employees(*)")
    .eq("id", id)
    .eq("company_id", companyId)
    .maybeSingle();
  if (!review) notFound();
  const [{ data: messages }, { data: ceoRequests }] = await Promise.all([
    supabase.from("aio_review_messages").select("id, sender, content, emotion, created_at").eq("review_id", review.id).eq("company_id", companyId).order("created_at"),
    // 테이블이 없으면(마이그레이션 전) data 가 null → 표시하지 않는다
    supabase
      .from("aio_ceo_todo_requests")
      .select("id, todos:aio_ceo_todos(id, title, status, resolution_note)")
      .eq("review_id", review.id)
      .eq("company_id", companyId)
      .order("created_at"),
  ]);
  const requestedTodos = (ceoRequests ?? []).map((r) => r.todos).filter((t): t is NonNullable<typeof t> => Boolean(t));

  const emp = review.employees as { id: string; name: string; role: string; avatar: string; position: string; is_active: boolean; custom_role?: unknown } | null;
  const employee = { name: emp?.name ?? "퇴사한 직원", role: emp?.role ?? "", avatar: emp?.avatar ?? "🤖" };
  const snapshot = parseSnapshot(review.snapshot);
  const progress = reviewProgress(review);
  const open = review.status === "in_progress" && Boolean(emp?.is_active);
  const strengths = parseStringList(review.strengths);
  const improvements = parseStringList(review.improvements);
  const actionItems = parseStringList(review.action_items);
  const report = parseReviewReport(review.report);
  const weekLabel = formatDate(`${review.week_start}T12:00:00Z`, { month: "long", day: "numeric" }) + " 주간";

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/reviews" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-4" /> 면담 목록
        </Link>
      </div>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-accent">
          <CritterAvatar role={employee.role} avatar={employee.avatar} status="meeting" size="md" />
        </span>
        <div className="flex-1">
          <h1 className="text-2xl">{employee.name} 님과의 1:1 성과 면담</h1>
          <p className="text-sm text-muted-foreground">
            {formatDate(`${review.week_start}T12:00:00Z`, { month: "long", day: "numeric", weekday: "short" })} 주간 ·{" "}
            {roleTitleOf(emp ?? employee)} · {snapshot?.positionLabel ?? emp?.position}
          </p>
        </div>
        <Badge variant={REVIEW_PROGRESS_META[progress].variant}>{REVIEW_PROGRESS_META[progress].label}</Badge>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="grid content-start gap-5">
          {snapshot ? (
            <section className="grid gap-3 rounded-2xl border-2 bg-card p-4">
              <h2 className="flex items-center gap-2 font-[family-name:var(--font-cute)] text-lg">📊 이번 주 성과 보고서</h2>
              {report ? (
                <ReportDeck
                  reviewId={review.id}
                  report={report}
                  snapshot={snapshot}
                  employee={{ name: employee.name, title: roleTitleOf(emp ?? employee), role: employee.role, avatar: employee.avatar }}
                  weekLabel={weekLabel}
                  canRegenerate={Boolean(emp?.is_active)}
                />
              ) : emp?.is_active ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-dashed p-4">
                  <p className="text-sm text-muted-foreground">숫자 · 차트는 시스템이 실제 기록으로 그리고, {employee.name} 님이 각 장의 글을 써요.</p>
                  <MakeReportButton reviewId={review.id} />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">이 면담에는 보고서가 없어요.</p>
              )}
            </section>
          ) : null}
          <ReviewChat reviewId={review.id} employee={employee} initialMessages={messages ?? []} open={open} quickPrompts={quickPromptsFor(snapshot)} />

          {review.status === "completed" ? (
            <section className="grid gap-5 rounded-2xl border-2 bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-[family-name:var(--font-cute)] text-xl">
                  <SparklesIcon className="size-5 text-primary" /> 면담 결과
                </h2>
                {review.applied_at ? (
                  <span className="text-xs text-muted-foreground">{formatDateTime(review.applied_at)} 반영 · 다음 업무부터 적용 중</span>
                ) : (
                  <Badge variant="warning">아직 직원에게 반영되지 않았어요</Badge>
                )}
              </div>
              {review.summary ? <p className="text-sm leading-relaxed">{review.summary}</p> : null}

              <div className="grid gap-3 md:grid-cols-3">
                <div className="grid content-start gap-2 rounded-xl bg-emerald-50 p-3 dark:bg-emerald-950/40">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2Icon className="size-4" /> 잘한 점
                  </h3>
                  <ul className="grid gap-1.5 text-sm">
                    {strengths.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ul>
                </div>
                <div className="grid content-start gap-2 rounded-xl bg-amber-50 p-3 dark:bg-amber-950/40">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 dark:text-amber-300">
                    <TriangleAlertIcon className="size-4" /> 보완할 점
                  </h3>
                  <ul className="grid gap-1.5 text-sm">
                    {improvements.length ? improvements.map((x, i) => <li key={i}>{x}</li>) : <li className="text-muted-foreground">특별히 없음</li>}
                  </ul>
                </div>
                <div className="grid content-start gap-2 rounded-xl bg-sky-50 p-3 dark:bg-sky-950/40">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-sky-800 dark:text-sky-300">
                    <ListChecksIcon className="size-4" /> 다음 주 실행 항목
                  </h3>
                  <ul className="grid gap-1.5 text-sm">
                    {actionItems.map((x, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span aria-hidden>☐</span>
                        {x}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {requestedTodos.length ? (
                <div className="grid gap-2 rounded-xl border-2 border-dashed p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                      <ClipboardListIcon className="size-4 text-primary" /> {employee.name} 님이 CEO 에게 요청한 일
                    </h3>
                    <Link href="/ceo-todos" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
                      CEO 할 일 보기 →
                    </Link>
                  </div>
                  <ul className="grid gap-1.5 text-sm">
                    {requestedTodos.map((t) => (
                      <li key={t.id} className="flex items-start justify-between gap-2">
                        <span className={t.status === "open" ? undefined : "text-muted-foreground line-through"}>{t.title}</span>
                        <Badge variant={CEO_TODO_STATUS_META[t.status as CeoTodoStatus]?.variant ?? "secondary"}>
                          {CEO_TODO_STATUS_META[t.status as CeoTodoStatus]?.label ?? t.status}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">처리하면 {employee.name} 님에게 메시지가 전달되고 다음 업무에 반영됩니다.</p>
                </div>
              ) : null}

              {review.employee_commitment ? (
                <figure className="flex items-start gap-3 rounded-xl border bg-muted/40 p-3">
                  <CritterAvatar role={employee.role} avatar={employee.avatar} status="working" size="sm" />
                  <blockquote className="text-sm italic">“{review.employee_commitment}”</blockquote>
                </figure>
              ) : null}

              <div className="border-t pt-4">
                <h3 className="mb-3 text-sm font-semibold">성장 계획 반영</h3>
                {emp?.is_active ? (
                  <OutcomeForm
                    reviewId={review.id}
                    employeeName={employee.name}
                    defaultRating={review.ceo_rating ?? review.suggested_rating ?? 3}
                    growthGoal={review.growth_goal ?? ""}
                    coachingNote={review.coaching_note ?? ""}
                    applied={Boolean(review.applied_at)}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">퇴사한 직원이라 반영할 수 없습니다.</p>
                )}
              </div>
            </section>
          ) : null}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <SnapshotPanel snapshot={snapshot} />
        </aside>
      </div>
    </div>
  );
}
