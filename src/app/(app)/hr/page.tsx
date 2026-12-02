import type { Metadata } from "next";
import Link from "next/link";
import { CritterAvatar } from "@/components/app/critter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, ScoreBar, Stat } from "@/components/ui/misc";
import { requireCompany } from "@/lib/services/session";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { isSupportRole } from "@/lib/agents/roles";
import { HR_RISK_META, findHrRisks, isOnLeave, moraleLabel, nextWorkday, parseHrRisks, staminaLabel } from "@/lib/agents/condition";
import { EVENT_CATALOG } from "@/lib/agents/prompts/company-event";
import { pairKey } from "@/lib/agents/prompts/small-talk";
import { dateInTz, daysAgoIso } from "@/lib/time";
import { formatDate, formatDateTime } from "@/lib/utils";
import { cancelEvent, grantLeave } from "./actions";
import { EventForm } from "./event-form";

export const metadata: Metadata = { title: "인사팀" };

const MIGRATION = "supabase/migrations/20261202000020_hr_welfare.sql";

export default async function HrPage() {
  const { supabase, companyId, settings } = await requireCompany();
  const timezone = settings?.timezone ?? "Asia/Seoul";
  const today = dateInTz(new Date(), timezone);

  const [{ data: employees, error }, { data: settingsRow }, { data: events }, { data: reports }, { data: overtimes }, { data: relations }] = await Promise.all([
    supabase
      .from("aio_employees")
      .select("id, name, avatar, role, custom_role, stamina, morale, leave_until, leave_reason")
      .eq("company_id", companyId)
      .eq("is_active", true)
      .order("level", { ascending: false }),
    supabase.from("aio_company_settings").select("welfare_points, workdays").eq("company_id", companyId).maybeSingle(),
    supabase.from("aio_company_events").select("id, kind, title, event_date, status, cost, created_by, summary, room_id").eq("company_id", companyId).order("event_date", { ascending: false }).limit(20),
    supabase.from("aio_hr_reports").select("id, summary, risks, created_at, author_id").eq("company_id", companyId).order("created_at", { ascending: false }).limit(3),
    supabase.from("aio_task_results").select("employee_id, created_at").eq("company_id", companyId).eq("stage", "overtime").gte("created_at", daysAgoIso(7)),
    supabase.from("aio_employee_relationships").select("employee_a, employee_b, affinity").eq("company_id", companyId),
  ]);

  if (error) {
    return (
      <div className="grid gap-6">
        <PageHeader title="인사팀" description="직원 컨디션 · 복지 · 회사 행사를 관리해요." />
        <EmptyState icon="🛠️" title="DB 업데이트가 필요해요">
          Supabase SQL Editor 에서 <code>{MIGRATION}</code> 을 실행한 뒤 새로고침하세요.
        </EmptyState>
      </div>
    );
  }

  const people = employees ?? [];
  const workers = people.filter((e) => !isSupportRole(e.role));
  const hrManager = people.find((e) => e.role === "hr_manager");
  const points = settingsRow?.welfare_points ?? 0;
  const tomorrow = nextWorkday(today, settingsRow?.workdays ?? []);
  const overtimeDays = (id: string) => new Set((overtimes ?? []).filter((o) => o.employee_id === id).map((o) => o.created_at.slice(0, 10))).size;
  const risks = findHrRisks({
    employees: workers.map((e) => ({ id: e.id, name: e.name, stamina: e.stamina, morale: e.morale, overtimes7d: overtimeDays(e.id) })),
    conflicts: (relations ?? []).map((r) => ({ a: r.employee_a, b: r.employee_b, affinity: r.affinity })),
  });
  const avg = (k: "stamina" | "morale") => (workers.length ? Math.round(workers.reduce((s, e) => s + e[k], 0) / workers.length) : 0);
  const onLeaveNow = people.filter((e) => isOnLeave(e.leave_until, today));
  const upcoming = (events ?? []).filter((e) => e.status === "planned");
  const past = (events ?? []).filter((e) => e.status !== "planned");
  const report = reports?.[0] ?? null;
  // 관계 지도: 가장 친한 / 가장 불편한 쌍
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const pairs = (relations ?? [])
    .filter((r) => nameOf.has(r.employee_a) && nameOf.has(r.employee_b))
    .map((r) => ({ key: pairKey(r.employee_a, r.employee_b), names: `${nameOf.get(r.employee_a)} ↔ ${nameOf.get(r.employee_b)}`, affinity: r.affinity }))
    .sort((a, b) => b.affinity - a.affinity);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="인사팀"
        description="직원의 체력 · 사기를 살피고 복지 포인트로 회사 행사를 열어요. 야근 · 경고 · 반려는 컨디션을 깎고, 정시 퇴근 · 승인 · 사담 · 행사는 회복시켜요. 체력이 바닥나면 번아웃 연차, 사기가 바닥나면 스스로 퇴사해요."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="🎁 복지 포인트" value={points} hint="업무일 하나를 마칠 때마다 +10" />
        <Stat label="🔋 평균 체력" value={avg("stamina")} hint={staminaLabel(avg("stamina")).label} />
        <Stat label="😊 평균 사기" value={avg("morale")} hint={moraleLabel(avg("morale")).label} />
        <Stat label="🏖️ 오늘 연차" value={onLeaveNow.length} hint={onLeaveNow.map((e) => e.name).join(", ") || "없음"} />
      </div>

      <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="인사팀장">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold">🤝 주간 인사 보고서</h2>
            <p className="text-xs text-muted-foreground">
              인사팀장이 주 1회 업무일 마지막(‘인사 정리’ 단계)에 직원 상태를 점검하고, 연차 · 행사를 CEO 결재로 제안해요.
            </p>
          </div>
          {hrManager ? (
            <Link href={`/employees/${hrManager.id}`} className="flex items-center gap-2 text-sm hover:underline">
              <CritterAvatar role={hrManager.role} avatar={hrManager.avatar} size="sm" /> {hrManager.name}
            </Link>
          ) : (
            <Button asChild size="sm" variant="outline">
              <Link href="/employees">인사팀장 채용하기</Link>
            </Button>
          )}
        </div>
        {report ? (
          <div className="grid gap-2 rounded-lg bg-muted/60 p-3 text-sm">
            <p className="text-xs text-muted-foreground">{formatDateTime(report.created_at)}</p>
            <p className="whitespace-pre-wrap">{report.summary}</p>
            {parseHrRisks(report.risks).length ? (
              <ul className="flex flex-wrap gap-1.5">
                {parseHrRisks(report.risks).map((r, i) => (
                  <li key={i}>
                    <Badge variant="warning">
                      {HR_RISK_META[r.kind].emoji} {r.detail}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : null}
            <Link href="/approvals" className="text-xs text-primary hover:underline">
              인사팀 제안은 CEO 결재에서 승인할 수 있어요 →
            </Link>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{hrManager ? "아직 보고서가 없어요. 다음 업무일이 끝날 때 첫 보고서를 써요." : "인사팀장이 없어요. 직원 화면에서 '인사팀장'을 채용하면 주간 보고서와 제안을 받을 수 있어요."}</p>
        )}
      </section>

      <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="직원 컨디션">
        <div>
          <h2 className="font-semibold">🩺 직원 컨디션</h2>
          <p className="text-xs text-muted-foreground">체력 {`<`}= 20 이면 다음 근무일 번아웃 연차, 사기 {`<`}= 10 이면 퇴사해요. 지친 직원에게는 미리 연차를 줄 수 있어요.</p>
        </div>
        {risks.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="지금 위험">
            {risks.map((r, i) => (
              <li key={i}>
                <Badge variant={r.kind === "resign" || r.kind === "burnout" ? "danger" : "warning"}>
                  {HR_RISK_META[r.kind].emoji} {r.detail}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-emerald-700 dark:text-emerald-400">지금은 눈에 띄는 위험이 없어요 ✨</p>
        )}
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {people.map((e) => {
            const leave = isOnLeave(e.leave_until, today);
            const planned = !leave && isOnLeave(e.leave_until, tomorrow);
            return (
              <li key={e.id} className="grid gap-2 rounded-lg bg-muted/60 p-3">
                <div className="flex items-center gap-2">
                  <CritterAvatar role={e.role} avatar={e.avatar} status={leave ? "leave" : "working"} size="sm" />
                  <div className="min-w-0 flex-1">
                    <Link href={`/employees/${e.id}`} className="block truncate text-sm font-medium hover:underline">
                      {e.name}
                    </Link>
                    <span className="block truncate text-xs text-muted-foreground">{roleTitleOf(e)}</span>
                  </div>
                  {leave ? <Badge variant="success">🏖️ 연차 중</Badge> : planned ? <Badge variant="secondary">🏖️ {formatDate(e.leave_until!, { month: "numeric", day: "numeric" })} 연차</Badge> : null}
                </div>
                <div className="grid grid-cols-[3.5rem_1fr_2rem] items-center gap-2 text-xs">
                  <span>🔋 체력</span>
                  <ScoreBar value={e.stamina} />
                  <span className="text-right tabular-nums">{e.stamina}</span>
                  <span>😊 사기</span>
                  <ScoreBar value={e.morale} />
                  <span className="text-right tabular-nums">{e.morale}</span>
                </div>
                {(leave || planned) && e.leave_reason ? <p className="text-[11px] text-muted-foreground">{e.leave_reason}</p> : null}
                {!leave && !planned ? (
                  <form action={grantLeave.bind(null, e.id)}>
                    <Button type="submit" size="sm" variant="outline" className="h-7 w-full text-xs">
                      🏖️ {formatDate(tomorrow, { month: "numeric", day: "numeric" })} 연차 주기
                    </Button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="grid gap-4 rounded-xl border bg-card p-5" aria-label="회사 행사">
        <div>
          <h2 className="font-semibold">🎉 회사 행사</h2>
          <p className="text-xs text-muted-foreground">
            행사 날 업무일의 ‘회사 행사’ 단계(퇴근 후)에 열리고, 대화는 <Link href="/chats?tab=event" className="text-primary hover:underline">직원 톡방 → 행사</Link> 에서 볼 수 있어요. 근속 30일 단위 기념일에는 🎂 근속 파티가 자동으로 열려요.
          </p>
        </div>
        <EventForm points={points} defaultDate={tomorrow} minDate={today} />

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid content-start gap-2">
            <h3 className="text-sm font-semibold">예정</h3>
            {upcoming.length ? (
              <ul className="grid gap-2">
                {upcoming.map((ev) => (
                  <li key={ev.id} className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 p-3 text-sm">
                    <span>
                      <b>{ev.title}</b>
                      <span className="block text-xs text-muted-foreground">
                        {formatDate(ev.event_date, { month: "long", day: "numeric", weekday: "short" })} · {ev.cost}점 · {ev.created_by === "hr" ? "인사팀 제안" : ev.created_by === "system" ? "자동" : "CEO"}
                      </span>
                    </span>
                    <form action={cancelEvent.bind(null, ev.id)}>
                      <Button type="submit" size="sm" variant="ghost" className="h-7 text-xs">
                        취소
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">예정된 행사가 없어요.</p>
            )}
          </div>
          <div className="grid content-start gap-2">
            <h3 className="text-sm font-semibold">지난 행사</h3>
            {past.length ? (
              <ul className="grid gap-2">
                {past.map((ev) => (
                  <li key={ev.id} className="rounded-lg bg-muted/60 p-3 text-sm">
                    <span className="flex items-center justify-between gap-2">
                      <b className={ev.status === "cancelled" ? "text-muted-foreground line-through" : ""}>{ev.title}</b>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatDate(ev.event_date, { month: "numeric", day: "numeric" })}</span>
                    </span>
                    {ev.summary ? <span className="block text-xs text-muted-foreground">{ev.summary}</span> : null}
                    {ev.room_id ? (
                      <Link href={`/chats?tab=event&room=${ev.room_id}`} className="text-xs text-primary hover:underline">
                        행사 대화 보기 →
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">아직 열린 행사가 없어요.</p>
            )}
          </div>
        </div>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">행사 종류별 득실</summary>
          <ul className="mt-2 grid gap-1">
            {Object.values(EVENT_CATALOG).map((e) => (
              <li key={e.kind}>
                {e.emoji} <b className="text-foreground">{e.label}</b> ({e.cost}점) — 득: {e.upside} / 실: {e.downside}
              </li>
            ))}
          </ul>
        </details>
      </section>

      {pairs.length ? (
        <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="관계 지도">
          <div>
            <h2 className="font-semibold">💞 관계 지도</h2>
            <p className="text-xs text-muted-foreground">점심 사담 · 행사로 쌓인 친밀도예요. 사이가 나쁜 쌍은 워크숍으로 회복할 수 있어요.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {[
              { label: "가장 친한 사이", items: pairs.filter((p) => p.affinity > 0).slice(0, 5) },
              { label: "가장 서먹한 사이", items: pairs.filter((p) => p.affinity < 0).reverse().slice(0, 5) },
            ].map((g) => (
              <div key={g.label} className="grid content-start gap-1.5">
                <h3 className="text-sm font-semibold">{g.label}</h3>
                {g.items.length ? (
                  g.items.map((p) => (
                    <p key={p.key} className="flex justify-between rounded-md bg-muted/60 px-3 py-1.5 text-sm">
                      <span>{p.names}</span>
                      <span className="tabular-nums">{p.affinity > 0 ? "+" : ""}{p.affinity}</span>
                    </p>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">없음</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
