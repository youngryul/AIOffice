import type { Metadata } from "next";
import Link from "next/link";
import { CoffeeIcon, MessageCircleHeartIcon } from "lucide-react";
import { CritterAvatar } from "@/components/app/critter";
import { SubmitButton } from "@/components/app/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, ScoreBar, ScorePill } from "@/components/ui/misc";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { POSITION_CONFIG } from "@/lib/agents/positions";
import { REVIEW_PROGRESS_META, reviewKeyLabel, reviewProgress, reviewedMonthLabel } from "@/lib/labels";
import { requireCompany } from "@/lib/services/session";
import { isMissingTableError } from "@/lib/services/reviews";
import { isFirstOfMonthInTz, monthEnd, monthStartInTz } from "@/lib/time";
import type { EmployeeStatus, Position } from "@/lib/types/domain";
import { formatDate } from "@/lib/utils";
import { startReview } from "./actions";

export const metadata: Metadata = { title: "월간 성과 면담" };
// 면담 시작 시 직원의 첫 인사(AI 호출)가 Server Action 안에서 실행된다
export const maxDuration = 120;

function Stars({ value }: { value: number | null }) {
  if (!value) return null;
  return (
    <span className="text-xs tracking-tight" aria-label={`CEO 평가 ${value}점`}>
      {"⭐".repeat(value)}
    </span>
  );
}

export default async function ReviewsPage() {
  const { supabase, companyId, settings } = await requireCompany();
  const now = new Date();
  const monthStart = monthStartInTz(now, settings.timezone);
  const isFirstDay = isFirstOfMonthInTz(now, settings.timezone);
  const monthLast = monthEnd(monthStart);

  const [{ data: employees }, thisMonth, { data: history }] = await Promise.all([
    supabase
      .from("aio_employees")
      .select("*")
      .eq("company_id", companyId)
      .eq("is_active", true)
      .order("level", { ascending: false }),
    // 이번 달 면담 = 그 달 안에 한 면담 (월간 전환 전에 이번 달 안에 한 주간 면담도 이번 달 면담으로 친다)
    supabase
      .from("aio_performance_reviews")
      .select("id, employee_id, week_start, status, ceo_rating, applied_at")
      .eq("company_id", companyId)
      .gte("week_start", monthStart)
      .lte("week_start", monthLast)
      .order("week_start", { ascending: false }),
    supabase
      .from("aio_performance_reviews")
      .select("id, employee_id, week_start, status, ceo_rating, suggested_rating, growth_goal, applied_at, employees:aio_employees(name, role, avatar)")
      .eq("company_id", companyId)
      .lt("week_start", monthStart)
      .order("week_start", { ascending: false })
      .limit(40),
  ]);

  if (isMissingTableError(thisMonth.error)) {
    return (
      <div className="grid gap-6">
        <PageHeader title="월간 성과 면담" />
        <EmptyState icon="🛠️" title="면담 기능용 DB 테이블이 아직 없습니다">
          Supabase Dashboard → SQL Editor 에서 <code>supabase/migrations/20261130000001_performance_reviews.sql</code> 을 실행한 뒤 새로고침하세요.
        </EmptyState>
      </div>
    );
  }

  // 한 직원이 이번 달에 면담을 여러 번 했으면 가장 최근 것
  const byEmployee = new Map<string, NonNullable<typeof thisMonth.data>[number]>();
  for (const r of thisMonth.data ?? []) if (!byEmployee.has(r.employee_id)) byEmployee.set(r.employee_id, r);
  const lastGoal = new Map<string, string>();
  for (const h of history ?? []) if (h.status === "completed" && h.growth_goal && !lastGoal.has(h.employee_id)) lastGoal.set(h.employee_id, h.growth_goal);

  const list = employees ?? [];
  const doneCount = list.filter((e) => ["completed", "applied"].includes(reviewProgress(byEmployee.get(e.id)))).length;
  const remaining = list.length - doneCount;
  const reviewedMonth = reviewedMonthLabel(monthStart);
  // 1일에 못 한 면담은 그 달 안(2일~말일)에 언제든 이어서 할 수 있다 — 1일이 지나면 "밀린 면담" 으로 안내
  const isLate = !isFirstDay && remaining > 0;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="월간 성과 면담"
        description="매월 1일, CEO 와 직원이 1:1 로 지난 한 달을 돌아봅니다. 1일을 놓쳤다면 그 달 안에 언제든 이어서 할 수 있어요. 합의한 개선 지침은 다음 업무부터 직원에게 그대로 반영됩니다."
      />

      <section className="flex flex-col gap-4 rounded-3xl border-2 bg-card p-5 sm:flex-row sm:items-center">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-accent" aria-hidden>
          <CoffeeIcon className="size-7 text-accent-foreground" />
        </span>
        <div className="grid flex-1 gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-[family-name:var(--font-cute)] text-xl">
              {reviewKeyLabel(monthStart)}
            </h2>
            <span className="text-xs text-muted-foreground">
              ({reviewedMonth} 성과 · {formatDate(`${monthStart}T12:00:00Z`, { month: "long", day: "numeric" })} ~ {formatDate(`${monthLast}T12:00:00Z`, { month: "long", day: "numeric" })} 진행)
            </span>
            {isFirstDay ? <Badge variant="warning">오늘은 면담의 날</Badge> : null}
            {isLate ? <Badge variant="danger">1일에 못 한 면담 {remaining}명 · 오늘 진행할 수 있어요</Badge> : null}
          </div>
          <div className="flex items-center gap-3">
            <ScoreBar value={doneCount} max={Math.max(list.length, 1)} className="max-w-xs" />
            <span className="text-sm tabular-nums text-muted-foreground">
              {doneCount}/{list.length}명 완료
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {list.length === 0
              ? "면담할 직원이 없습니다."
              : remaining === 0
                ? "이번 달 면담을 모두 마쳤어요. 다음 달 1일에 성장 결과를 확인해 보세요."
                : isLate
                  ? `1일에 하지 못한 면담이 ${remaining}명 남았어요. 이번 달 ${formatDate(`${monthLast}T12:00:00Z`, { month: "long", day: "numeric", weekday: "short" })}까지 이어서 진행할 수 있고, ${reviewedMonth} 한 달 성과로 대화합니다.`
                  : `아직 ${remaining}명과 면담이 남았어요. ${reviewedMonth} 한 달 성과 데이터를 근거로 대화합니다.`}
          </p>
        </div>
      </section>

      {list.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((e) => {
            const review = byEmployee.get(e.id);
            const progress = reviewProgress(review);
            const meta = REVIEW_PROGRESS_META[progress];
            const goal = lastGoal.get(e.id);
            return (
              <article key={e.id} className="flex flex-col gap-3 rounded-2xl border-2 bg-card p-4">
                <div className="flex items-center gap-3">
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-muted">
                    <CritterAvatar role={e.role} avatar={e.avatar} status={e.status as EmployeeStatus} size="md" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{e.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {roleTitleOf(e)} · {POSITION_CONFIG[e.position as Position]?.label}
                    </p>
                  </div>
                  <ScorePill value={Math.round(Number(e.performance_score))} />
                </div>
                <div className="flex items-center gap-2">
                  {progress === "not_started" && isLate ? <Badge variant="danger">밀린 면담</Badge> : <Badge variant={meta.variant}>{meta.label}</Badge>}
                  <Stars value={review?.ceo_rating ?? null} />
                </div>
                <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground">{goal ? `지난 목표 · ${goal}` : "첫 면담이에요."}</p>
                <div className="mt-auto">
                  {review ? (
                    <Button asChild variant={progress === "in_progress" ? "default" : "outline"} size="sm" className="w-full">
                      <Link href={`/reviews/${review.id}`}>{progress === "in_progress" ? "이어서 대화하기" : "면담 결과 보기"}</Link>
                    </Button>
                  ) : (
                    <form action={startReview.bind(null, e.id)}>
                      <SubmitButton size="sm" className="w-full" pendingText={`${e.name} 님이 면담실로 오는 중…`}>
                        <MessageCircleHeartIcon /> 면담 시작
                      </SubmitButton>
                    </form>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState icon="🧑‍💼" title="면담할 직원이 없습니다">
          <Link href="/employees" className="underline">
            직원 화면
          </Link>
          에서 먼저 직원을 채용하세요.
        </EmptyState>
      )}

      <section className="grid gap-3">
        <h2 className="text-sm font-semibold">지난 면담 기록</h2>
        {history?.length ? (
          <ul className="grid gap-2">
            {history.map((h) => {
              const emp = h.employees as { name: string; role: string; avatar: string } | null;
              const progress = reviewProgress(h);
              return (
                <li key={h.id}>
                  <Link href={`/reviews/${h.id}`} className="flex items-center gap-3 rounded-xl border bg-card px-3 py-2 text-sm hover:bg-accent/50">
                    <CritterAvatar role={emp?.role} avatar={emp?.avatar} size="xs" />
                    <span className="w-28 shrink-0 truncate text-xs text-muted-foreground tabular-nums">{reviewKeyLabel(h.week_start)}</span>
                    <span className="w-20 shrink-0 truncate font-medium">{emp?.name ?? "퇴사자"}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{h.growth_goal ?? (progress === "in_progress" ? "(마무리하지 않은 면담)" : "-")}</span>
                    <Stars value={h.ceo_rating ?? null} />
                    <Badge variant={REVIEW_PROGRESS_META[progress].variant} className="hidden sm:inline-flex">
                      {REVIEW_PROGRESS_META[progress].label}
                    </Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">아직 지난 면담 기록이 없습니다. 이번 달 면담이 첫 기록이 됩니다.</p>
        )}
      </section>
    </div>
  );
}
