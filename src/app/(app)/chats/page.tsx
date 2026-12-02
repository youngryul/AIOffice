import type { Metadata } from "next";
import Link from "next/link";
import { CritterAvatar } from "@/components/app/critter";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { parseActionItems } from "@/lib/agents/prompts/team-chat";
import { requireCompany } from "@/lib/services/session";
import { isMissingTableError } from "@/lib/services/reviews";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { LiveRefresh } from "./live-refresh";

export const metadata: Metadata = { title: "직원 톡방" };

type Employee = { id: string; name: string; avatar: string; role: string; custom_role: unknown };

type RoomKind = "work" | "casual" | "event";

const TAB_META: Record<RoomKind, { label: string; description: string; emptyIcon: string; emptyTitle: string; emptyBody: string }> = {
  work: {
    label: "💬 업무 톡방",
    description: "업무일의 '직원 톡방' 단계에서 직원들이 필요한 동료를 골라 스스로 방을 만들어요. 여기서 정한 결론과 할 일은 이후 업무에 그대로 반영됩니다.",
    emptyIcon: "💬",
    emptyTitle: "아직 만들어진 톡방이 없어요",
    emptyBody: "업무일이 팀 검토 단계를 지나면, 동료와 맞춰야 할 일이 있는 직원이 단톡방을 열어요.",
  },
  casual: {
    label: "🍱 점심 사담",
    description: "점심시간에 직원들이 업무와 상관없는 수다를 떨어요. 분위기에 따라 서로의 친밀도와 사기가 오르내리고, 친한 동료는 업무 톡방에도 더 자주 불러요. 사담은 업무 지시에 들어가지 않아요.",
    emptyIcon: "🍱",
    emptyTitle: "아직 점심 사담이 없어요",
    emptyBody: "업무일이 직원 톡방 단계를 지나 점심시간이 되면, 직원 2~3명이 모여 수다를 떨어요.",
  },
  event: {
    label: "🎉 회사 행사",
    description: "회식 · 퀴즈 대회 · 워크숍 · MVP 시상 · 근속 파티에서 오간 대화예요. 행사는 인사팀 화면에서 열 수 있어요.",
    emptyIcon: "🎉",
    emptyTitle: "아직 열린 행사가 없어요",
    emptyBody: "인사팀 화면에서 복지 포인트로 행사를 잡으면, 그날 퇴근 후에 열려요.",
  },
};

const ROOM_COLUMNS ="id, title, purpose, status, summary, action_items, created_at, last_message_at, created_by, members:aio_chat_room_members(employee_id)";

export default async function ChatsPage({ searchParams }: { searchParams: Promise<{ room?: string; tab?: string }> }) {
  const { room: roomParam, tab } = await searchParams;
  const kind: RoomKind = tab === "casual" || tab === "event" ? tab : "work";
  // 업무가 아닌 방 (사담 · 행사): 결론 · 할 일 없이 대화만
  const casual = kind !== "work";
  const meta = TAB_META[kind];
  const { supabase, companyId } = await requireCompany();

  const listRooms = (k: RoomKind | null) => {
    const q = supabase.from("aio_chat_rooms").select(ROOM_COLUMNS).eq("company_id", companyId);
    return (k ? q.eq("kind", k) : q).order("last_message_at", { ascending: false }).limit(60);
  };
  const [first, { data: employees }] = await Promise.all([
    listRooms(kind),
    supabase.from("aio_employees").select("id, name, avatar, role, custom_role").eq("company_id", companyId),
  ]);
  // kind 컬럼이 아직 없으면(사담 마이그레이션 전) 업무 탭은 예전처럼 전체 방, 사담 · 행사 탭은 비어 있다
  const kindReady = first.error?.code !== "42703";
  const { data: rooms, error } = kindReady ? first : casual ? { data: [], error: null } : await listRooms(null);

  const tabs = (
    <nav aria-label="톡방 종류" className="flex flex-wrap gap-2">
      {(Object.keys(TAB_META) as RoomKind[]).map((k) => ({ key: k, label: TAB_META[k].label, active: k === kind })).map((t) => (
        <Link
          key={t.key}
          href={t.key === "work" ? "/chats" : `/chats?tab=${t.key}`}
          aria-current={t.active ? "page" : undefined}
          className={cn("rounded-full border-2 px-4 py-1.5 text-sm font-semibold transition-colors hover:border-primary/50", t.active && "border-primary bg-accent/50")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );

  if (isMissingTableError(error)) {
    return (
      <div className="grid gap-6">
        <PageHeader title="직원 톡방" description="직원들이 업무를 위해 스스로 만든 단톡방을 모두 볼 수 있어요." />
        <EmptyState icon="🛠️" title="DB 업데이트가 필요해요">
          Supabase SQL Editor 에서 <code>supabase/migrations/20261201000050_employee_chats.sql</code> 을 실행한 뒤 새로고침하세요.
        </EmptyState>
      </div>
    );
  }

  const byId = new Map<string, Employee>((employees ?? []).map((e) => [e.id, e]));
  const list = rooms ?? [];
  const selected = list.find((r) => r.id === roomParam) ?? list[0] ?? null;
  const { data: messages } = selected
    ? await supabase.from("aio_chat_messages").select("id, employee_id, kind, content, created_at").eq("room_id", selected.id).eq("company_id", companyId).order("created_at")
    : { data: [] };

  // 날짜별로 묶기 (최근 날짜가 위)
  const groups = new Map<string, typeof list>();
  for (const r of list) {
    const day = formatDate(r.created_at, { month: "long", day: "numeric", weekday: "short" });
    groups.set(day, [...(groups.get(day) ?? []), r]);
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="직원 톡방"
        description={meta.description}
      />
      {tabs}

      {casual && !kindReady ? (
        <EmptyState icon="🛠️" title="DB 업데이트가 필요해요">
          Supabase SQL Editor 에서 <code>supabase/migrations/20261202000010_small_talk.sql</code> 을 실행한 뒤 새로고침하세요.
        </EmptyState>
      ) : !list.length ? (
        <EmptyState icon={meta.emptyIcon} title={meta.emptyTitle}>
          {meta.emptyBody}
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[19rem_1fr]">
          <nav aria-label="톡방 목록" className="grid content-start gap-4 lg:max-h-[calc(100vh-12rem)] lg:overflow-y-auto lg:pr-1">
            {[...groups.entries()].map(([day, items]) => (
              <section key={day} className="grid gap-1.5">
                <h2 className="px-1 text-xs font-semibold text-muted-foreground">{day}</h2>
                <ul className="grid gap-1.5">
                  {items.map((r) => {
                    const members = (r.members ?? []).map((m) => byId.get(m.employee_id)).filter((m): m is Employee => Boolean(m));
                    const active = r.id === selected?.id;
                    return (
                      <li key={r.id}>
                        <Link
                          href={`/chats?${casual ? `tab=${kind}&` : ""}room=${r.id}`}
                          aria-current={active ? "page" : undefined}
                          className={cn("grid gap-1.5 rounded-xl border-2 bg-card p-3 transition-colors hover:border-primary/50", active && "border-primary bg-accent/50")}
                        >
                          <span className="flex items-start justify-between gap-2">
                            <span className="line-clamp-1 text-sm font-semibold">{r.title}</span>
                            {r.status === "open" ? <Badge variant="warning">대화 중</Badge> : <Badge variant="secondary">{casual ? "끝" : "결론"}</Badge>}
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="flex -space-x-2">
                              {members.slice(0, 4).map((m) => (
                                <span key={m.id} className="flex size-7 items-center justify-center rounded-full border-2 border-card bg-muted" title={m.name}>
                                  <CritterAvatar role={m.role} avatar={m.avatar} status={casual ? "break" : "meeting"} size="sm" />
                                </span>
                              ))}
                            </span>
                            <span className="truncate text-xs text-muted-foreground">{members.map((m) => m.name).join(", ")}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>

          {selected ? (
            <section className="grid content-start gap-3 rounded-2xl border-2 bg-card" aria-label={`${selected.title} 대화`}>
              <header className="grid gap-1 border-b-2 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-[family-name:var(--font-cute)] text-xl">{casual ? "" : "💬 "}{selected.title}</h2>
                  <span className="text-xs text-muted-foreground">{formatDateTime(selected.created_at)} 개설</span>
                </div>
                {selected.purpose ? <p className="text-sm text-muted-foreground">정할 것: {selected.purpose}</p> : null}
                <p className="text-xs text-muted-foreground">
                  참여{" "}
                  {(selected.members ?? [])
                    .map((m) => byId.get(m.employee_id))
                    .filter((m): m is Employee => Boolean(m))
                    .map((m) => `${m.name}(${roleTitleOf(m)})${m.id === selected.created_by ? " 👑" : ""}`)
                    .join(" · ")}
                </p>
              </header>

              {selected.summary ? (
                <div className="mx-5 grid gap-2 rounded-xl border-2 border-dashed border-primary/60 bg-accent/30 p-3">
                  <p className="text-sm">
                    <b>📌 결론</b> {selected.summary}
                  </p>
                  {parseActionItems(selected.action_items).length ? (
                    <ul className="grid gap-1 text-sm">
                      {parseActionItems(selected.action_items).map((a, i) => (
                        <li key={i} className="flex gap-1.5">
                          <span aria-hidden>☐</span>
                          <span>
                            <b>{byId.get(a.employee_id)?.name ?? a.name}</b> {a.task}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="text-xs text-muted-foreground">이 결론과 할 일은 참여한 직원들의 이후 업무 지시에 들어가요.</p>
                </div>
              ) : null}

              <ol className="grid gap-3 px-5 pb-5">
                {(messages ?? []).map((m, i, all) => {
                  if (m.kind === "system" || !m.employee_id) {
                    return (
                      <li key={m.id} className="justify-self-center rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
                        {m.content}
                      </li>
                    );
                  }
                  const who = byId.get(m.employee_id);
                  const continued = all[i - 1]?.employee_id === m.employee_id;
                  return (
                    <li key={m.id} className="flex items-start gap-2.5">
                      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full bg-muted", continued && "invisible")} aria-hidden={continued}>
                        {who ? <CritterAvatar role={who.role} avatar={who.avatar} status={casual ? "break" : "meeting"} size="sm" /> : "🤖"}
                      </span>
                      <div className="grid max-w-[80%] gap-1">
                        {continued ? null : (
                          <span className="text-xs font-semibold">
                            {who?.name ?? "퇴사한 직원"} <span className="font-normal text-muted-foreground">{who ? roleTitleOf(who) : ""}</span>
                          </span>
                        )}
                        <span className="flex items-end gap-1.5">
                          <span className="rounded-2xl rounded-tl-sm border-2 bg-background px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap">{m.content}</span>
                          <time className="shrink-0 text-[10px] text-muted-foreground" dateTime={m.created_at}>
                            {formatDate(m.created_at, { hour: "2-digit", minute: "2-digit" })}
                          </time>
                        </span>
                      </div>
                    </li>
                  );
                })}
                {selected.status === "open" ? (
                  <li className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex gap-0.5" aria-hidden>
                      <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
                      <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
                      <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
                    </span>
                    대화 중이에요 — 새 메시지가 오면 자동으로 보여요
                  </li>
                ) : null}
              </ol>
              <LiveRefresh active={selected.status === "open"} />
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
