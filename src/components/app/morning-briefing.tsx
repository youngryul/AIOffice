"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ChevronUpIcon, FastForwardIcon, Loader2Icon, MegaphoneIcon, MessageSquarePlusIcon, PlayIcon, RotateCcwIcon, SendIcon } from "lucide-react";
import { CritterAvatar } from "@/components/app/critter";
import { START_WORKDAY_EVENT } from "@/components/app/workday-runner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form-controls";
import { postCeoDirective } from "@/app/(app)/dashboard/actions";
import { CEO_AVATAR_IMAGE } from "@/lib/avatar-images";
import type { BriefingDirective, BriefingPerson, BriefingTodo, MorningBriefingData } from "@/lib/services/briefing";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* 대본: 비서실장이 차례로 하는 말 (데이터 기반 템플릿 — 즉시, 비용 0)        */
/* ------------------------------------------------------------------ */

type Beat =
  | { id: string; kind: "say"; text: string }
  | { id: string; kind: "todos" }
  | { id: string; kind: "stats"; text: string };

function scheduleLine(d: MorningBriefingData): string {
  if (d.runToday === "running") return "직원들은 이미 업무를 시작했어요. 지금 지시하시면 남은 업무부터 바로 반영할게요.";
  if (d.runToday === "completed") return "오늘 업무 사이클은 이미 끝났어요. 지금 지시는 다음 업무 실행부터 반영돼요.";
  if (d.workMode === "REAL") return `오늘 업무는 ${d.startTime}에 시작해요. 아침 회의에서 대표님 지시대로 업무를 나눌게요.`;
  return "대표님이 업무 시작 버튼을 누르시면 바로 아침 회의부터 시작해요.";
}

function buildScript(d: MorningBriefingData): Beat[] {
  const beats: Beat[] = [{ id: "hello", kind: "say", text: `${d.greeting}, 대표님! ${d.dateLabel} 브리핑 시작할게요 ☀️` }];
  if (d.todoCount > 0) {
    const urgent = d.todos.filter((t) => t.priority === "high").length;
    beats.push({
      id: "todo-intro",
      kind: "say",
      text: `오늘 대표님이 직접 챙기셔야 할 일이 ${d.todoCount}건 있어요.${urgent ? ` 그중 ${urgent}건은 급한 일이에요!` : ""}`,
    });
    beats.push({ id: "todos", kind: "todos" });
  } else {
    beats.push({ id: "todo-none", kind: "say", text: "직원들이 대표님께 요청한 일은 지금 하나도 없어요. 깔끔하네요 ✨" });
  }
  const extras: string[] = [];
  if (d.pendingApprovals) extras.push(`결재 대기 ${d.pendingApprovals}건`);
  if (d.pendingReviews) extras.push(`${d.reviewsOverdue ? "밀린" : "이번 주"} 성과 면담 ${d.pendingReviews}명`);
  if (extras.length) beats.push({ id: "stats", kind: "stats", text: `그 밖에 ${extras.join(", ")}이 기다리고 있어요.` });
  beats.push({ id: "schedule", kind: "say", text: scheduleLine(d) });
  beats.push({ id: "ask", kind: "say", text: "오늘 직원들에게 전할 업무 지시가 있으신가요? 짧게 말씀해 주시면 전 직원에게 공유할게요." });
  return beats;
}

/* ------------------------------------------------------------------ */
/* 타임라인: 대본 + (CEO 지시 → 비서실장 답변 → 전사 공유 카드) 반복           */
/* ------------------------------------------------------------------ */

interface Exchange {
  key: string;
  /** null = 특별한 지시 없음 */
  text: string | null;
  directive: BriefingDirective | null;
  /** 방금 CEO 가 보낸 것 — 다시 보기와 달리 CEO 말풍선은 기다림 없이 바로 뜬다 */
  fresh: boolean;
}

type Item =
  | { key: string; from: "cos"; beat: Beat }
  | { key: string; from: "ceo"; text: string | null; fresh: boolean }
  | { key: string; from: "reply"; directive: BriefingDirective }
  | { key: string; from: "share"; directive: BriefingDirective };

function toTimeline(script: Beat[], exchanges: Exchange[]): Item[] {
  const items: Item[] = script.map((beat) => ({ key: beat.id, from: "cos", beat }));
  for (const ex of exchanges) {
    items.push({ key: `${ex.key}-ceo`, from: "ceo", text: ex.text, fresh: ex.fresh });
    if (!ex.directive) continue; // 비서실장이 아직 답하는 중
    items.push({ key: `${ex.key}-reply`, from: "reply", directive: ex.directive });
    if (ex.directive.content) items.push({ key: `${ex.key}-share`, from: "share", directive: ex.directive });
  }
  return items;
}

/** 다음 말풍선이 뜨기까지 — 비서실장은 글자 수만큼 "입력 중…" 을 보여 준다 */
function delayFor(item: Item): number {
  switch (item.from) {
    case "ceo":
      return item.fresh ? 0 : 500;
    case "cos":
      return item.beat.kind === "todos" ? 900 : Math.min(1500, 420 + ("text" in item.beat ? item.beat.text.length : 0) * 15);
    case "reply":
      return Math.min(1400, 400 + (item.directive.cosReply?.length ?? 0) * 10);
    case "share":
      return 500;
  }
}

const SUGGESTIONS = ["오늘은 AI 에이전트 소식 위주로 봐 주세요", "콘텐츠는 숏폼 위주로 기획해 주세요", "사업 기회는 바로 만들 수 있는 것만 추려 주세요"];

const PRIORITY_META: Record<BriefingTodo["priority"], { label: string; className: string }> = {
  high: { label: "급함", className: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" },
  normal: { label: "보통", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  low: { label: "여유", className: "bg-muted text-muted-foreground" },
};

/* ------------------------------------------------------------------ */
/* 말풍선                                                              */
/* ------------------------------------------------------------------ */

function CosLine({ chief, showAvatar, wide, children }: { chief: BriefingPerson | null; showAvatar: boolean; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-end gap-2.5">
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", showAvatar ? "bg-accent" : "invisible")}>
        {showAvatar ? <CritterAvatar role="chief_of_staff" avatar={chief?.avatar} status="working" size="sm" /> : null}
      </span>
      <div className={cn("flex min-w-0 flex-col gap-1", wide ? "w-full max-w-xl" : "max-w-[80%]")}>
        {showAvatar ? <span className="text-xs font-medium">{chief?.name ?? "비서실"} · 비서실장</span> : null}
        <div className="origin-bottom-left animate-pop-in rounded-2xl rounded-bl-md border bg-muted/60 px-4 py-2.5 text-sm">{children}</div>
      </div>
    </div>
  );
}

/** 이어서 말하는 중이면(바로 앞이 비서실장 말풍선) 아바타 자리를 비워 둔다 — 말풍선이 뜰 때 아바타가 튀지 않게 */
function TypingDots({ chief, showAvatar }: { chief: BriefingPerson | null; showAvatar: boolean }) {
  return (
    <div className="flex items-end gap-2.5">
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", showAvatar ? "bg-accent" : "invisible")}>
        {showAvatar ? <CritterAvatar role="chief_of_staff" avatar={chief?.avatar} status="writing" size="sm" /> : null}
      </span>
      <span className="flex animate-pop-in items-center gap-1 rounded-2xl rounded-bl-md border bg-muted/60 px-4 py-3" aria-label={`${chief?.name ?? "비서실장"} 님이 입력 중`}>
        <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
        <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
        <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
      </span>
    </div>
  );
}

function CeoLine({ text }: { text: string | null }) {
  return (
    <div className="flex items-end justify-end gap-2">
      <p
        className={cn(
          "max-w-[80%] origin-bottom-right animate-pop-in rounded-2xl rounded-br-md px-4 py-2.5 text-sm whitespace-pre-line shadow-[0_2px_0_var(--primary-shadow)]",
          text ? "bg-primary text-primary-foreground" : "border bg-card text-muted-foreground",
        )}
      >
        {text ?? "오늘은 특별한 지시 없어요. 평소대로 부탁해요."}
      </p>
      {/* eslint-disable-next-line @next/next/no-img-element -- 투명 배경 캐릭터 PNG 를 원본 그대로 표시 */}
      <img src={CEO_AVATAR_IMAGE} alt="" aria-hidden draggable={false} className="size-10 shrink-0 object-contain" />
    </div>
  );
}

function Avatars({ people, max = 4 }: { people: BriefingPerson[]; max?: number }) {
  return (
    <span className="flex -space-x-2">
      {people.slice(0, max).map((p) => (
        <span key={p.id} className="flex size-7 items-center justify-center rounded-full border-2 border-card bg-accent" title={p.name}>
          <CritterAvatar role={p.role} avatar={p.avatar} status="working" size="xs" />
        </span>
      ))}
      {people.length > max ? <span className="flex size-7 items-center justify-center rounded-full border-2 border-card bg-muted text-[10px]">+{people.length - max}</span> : null}
    </span>
  );
}

function TodoCard({ todos, total }: { todos: BriefingTodo[]; total: number }) {
  return (
    <div className="grid gap-2">
      <ol className="grid gap-1.5">
        {todos.map((t, i) => (
          <li key={t.id} className="flex animate-pop-in items-start gap-2.5 rounded-xl border bg-card px-3 py-2" style={{ animationDelay: `${i * 90}ms` }}>
            <span className={cn("mt-0.5 shrink-0 rounded-full px-1.5 text-[10px] font-semibold", PRIORITY_META[t.priority].className)}>{PRIORITY_META[t.priority].label}</span>
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="font-medium">{t.title}</p>
              {t.detail ? <p className="line-clamp-2 text-xs text-muted-foreground">{t.detail}</p> : null}
              {t.requesters.length ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Avatars people={t.requesters} />
                  <span className="truncate">
                    {t.requesters.map((r) => r.name).join(", ")} 요청
                    {t.requesters.length === 1 && t.requesters[0].note ? ` — “${t.requesters[0].note}”` : ""}
                  </span>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <Link href="/ceo-todos" className="justify-self-start text-xs font-medium text-primary hover:underline">
        {total > todos.length ? `외 ${total - todos.length}건 포함 ` : ""}CEO 할 일 전체 보기 →
      </Link>
    </div>
  );
}

function ShareCard({ directive, employees }: { directive: BriefingDirective; employees: BriefingPerson[] }) {
  // 비서실장이 직원별 적용 포인트를 만들었으면 그걸, 아니면 전 직원 "확인" 만 보여 준다
  const rows = directive.notes.length ? directive.notes : employees.map((employee) => ({ employee, note: null as string | null }));
  return (
    <div className="grid gap-2">
      <p className="flex items-center gap-1.5 font-medium">
        <MegaphoneIcon className="size-4 text-primary" /> 전 직원 {rows.length}명에게 공유했어요
      </p>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {rows.map(({ employee, note }, i) => (
          <li key={employee.id} className="flex animate-pop-in items-start gap-2 rounded-xl border bg-card px-2.5 py-2" style={{ animationDelay: `${150 + i * 140}ms` }}>
            <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-accent">
              <CritterAvatar role={employee.role} avatar={employee.avatar} status="working" size="xs" />
              <span
                className="absolute -right-1 -bottom-1 flex size-4 animate-stamp items-center justify-center rounded-full bg-emerald-500 text-[9px] font-bold text-white"
                style={{ animationDelay: `${400 + i * 140}ms` }}
                aria-hidden
              >
                ✓
              </span>
            </span>
            <div className="grid min-w-0 gap-0.5">
              <span className="text-xs font-medium">{employee.name}</span>
              <span className="text-xs text-muted-foreground">{note ?? "확인했습니다!"}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 본체                                                                */
/* ------------------------------------------------------------------ */

const toExchange = (d: BriefingDirective): Exchange => ({ key: d.id, text: d.content, directive: d, fresh: false });

/**
 * 비서실장 아침 브리핑 — 대시보드 맨 위.
 * 오늘 지시를 아직 안 했으면 자동으로 재생되고, 했으면 "오늘의 CEO 지시" 요약으로 접혀 있다.
 */
export function MorningBriefing({ data, aiReady }: { data: MorningBriefingData; aiReady: boolean }) {
  const [open, setOpen] = useState(data.directives.length === 0);
  const [script, setScript] = useState(() => buildScript(data));
  const [exchanges, setExchanges] = useState<Exchange[]>(() => data.directives.map(toExchange));
  const [revealed, setRevealed] = useState(0);
  const [input, setInput] = useState("");
  const [sending, startSend] = useTransition();
  const [started, setStarted] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const timeline = toTimeline(script, exchanges);
  const next = timeline[revealed];
  const playing = open && revealed < timeline.length;
  const canTalk = open && revealed >= script.length && !data.directivesUnavailable;
  const lastDirective = [...exchanges].reverse().find((e) => e.directive)?.directive ?? null;
  const showFinal = open && !playing && !sending && lastDirective !== null;
  const canStartWorkday = data.workMode === "FAST" && aiReady && (data.runToday === "none" || data.runToday === "stopped") && !started;

  // 한 번에 말풍선 하나씩: 다음 항목의 "입력 중" 시간이 지나면 공개
  useEffect(() => {
    if (!open || !next) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setRevealed((r) => r + 1), reduce ? 0 : delayFor(next));
    return () => window.clearTimeout(timer);
  }, [open, next]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [revealed, sending, showFinal]);

  function replay() {
    setScript(buildScript(data));
    setExchanges(data.directives.map(toExchange));
    setRevealed(0);
    setOpen(true);
  }

  /** 다시 재생하지 않고 지난 대화를 그대로 펼친 채 입력창으로 */
  function addDirective() {
    const s = buildScript(data);
    const ex = data.directives.map(toExchange);
    setScript(s);
    setExchanges(ex);
    setRevealed(toTimeline(s, ex).length);
    setOpen(true);
    window.setTimeout(() => inputRef.current?.focus(), 50);
  }

  function send(content: string | null) {
    const text = content?.trim() ?? null;
    if (text === "" || sending || !canTalk) return;
    const key = `local-${Date.now()}`;
    setExchanges((xs) => [...xs, { key, text, directive: null, fresh: true }]);
    setInput("");
    startSend(async () => {
      const res = await postCeoDirective(text);
      if ("error" in res) {
        toast.error(res.error);
        setExchanges((xs) => xs.filter((x) => x.key !== key));
        setRevealed((r) => Math.min(r, toTimeline(script, exchanges).length));
        if (text) setInput(text);
        return;
      }
      setExchanges((xs) => xs.map((x) => (x.key === key ? { ...x, directive: res.directive } : x)));
    });
  }

  function startWorkday() {
    setStarted(true);
    window.dispatchEvent(new Event(START_WORKDAY_EVENT));
    document.getElementById("office-heading")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const chief = data.chief;

  if (!open) {
    const given = data.directives.filter((d) => d.content);
    return (
      <section aria-label="비서실장 아침 브리핑" className="flex flex-col gap-3 rounded-2xl border-2 bg-card p-4 shadow-[0_3px_0_var(--border-strong)] sm:flex-row sm:items-center">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent">
          <CritterAvatar role="chief_of_staff" avatar={chief?.avatar} status="working" size="sm" />
        </span>
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MegaphoneIcon className="size-3.5 text-primary" /> 오늘의 CEO 지시 · {data.dateLabel}
          </p>
          {given.length ? (
            <ul className="grid gap-0.5 text-sm font-medium">
              {given.map((d) => (
                <li key={d.id} className="line-clamp-2">
                  “{d.content}”
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">특별한 지시 없음 — 평소 계획대로 진행 중이에요.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.todoCount > 0 ? (
            <Link href="/ceo-todos" className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-200 dark:bg-rose-950 dark:text-rose-300">
              CEO 할 일 {data.todoCount}건
            </Link>
          ) : null}
          <Button variant="outline" size="sm" onClick={replay}>
            <RotateCcwIcon /> 브리핑 다시 보기
          </Button>
          {!data.directivesUnavailable ? (
            <Button size="sm" onClick={addDirective}>
              <MessageSquarePlusIcon /> 지시 추가
            </Button>
          ) : null}
        </div>
      </section>
    );
  }

  const shown = timeline.slice(0, revealed);
  return (
    <section aria-label="비서실장 아침 브리핑" className="flex flex-col overflow-hidden rounded-2xl border-2 bg-card shadow-[0_3px_0_var(--border-strong)]">
      <header className="flex items-center gap-3 border-b-2 px-4 py-3">
        <span className="flex size-11 shrink-0 animate-bob items-center justify-center rounded-full bg-accent">
          <CritterAvatar role="chief_of_staff" avatar={chief?.avatar} status="working" size="sm" />
        </span>
        <div className="grid flex-1 leading-tight">
          <h2 className="text-lg">아침 브리핑</h2>
          <span className="text-xs text-muted-foreground">
            {chief?.name ?? "비서실"} 비서실장 · {data.dateLabel}
          </span>
        </div>
        {playing && revealed < script.length ? (
          <Button variant="ghost" size="sm" onClick={() => setRevealed(script.length)}>
            <FastForwardIcon /> 건너뛰기
          </Button>
        ) : null}
        {data.directives.length > 0 || exchanges.some((e) => e.directive) ? (
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)} aria-label="브리핑 접기">
            <ChevronUpIcon /> 접기
          </Button>
        ) : null}
      </header>

      <div ref={scrollRef} className="flex max-h-[34rem] min-h-64 flex-col gap-3 overflow-y-auto p-4" aria-live="polite">
        {shown.map((item, i) => {
          const prev = shown[i - 1];
          const firstOfGroup = !prev || prev.from === "ceo";
          if (item.from === "ceo") return <CeoLine key={item.key} text={item.text} />;
          if (item.from === "reply")
            return (
              <CosLine key={item.key} chief={chief} showAvatar={firstOfGroup}>
                {item.directive.cosReply}
              </CosLine>
            );
          if (item.from === "share")
            return (
              <CosLine key={item.key} chief={chief} showAvatar={false} wide>
                <ShareCard directive={item.directive} employees={data.employees} />
              </CosLine>
            );
          const beat = item.beat;
          return (
            <CosLine key={item.key} chief={chief} showAvatar={firstOfGroup} wide={beat.kind !== "say"}>
              {beat.kind === "todos" ? (
                <TodoCard todos={data.todos} total={data.todoCount} />
              ) : beat.kind === "stats" ? (
                <div className="grid gap-2">
                  <p>{beat.text}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {data.pendingApprovals ? (
                      <Link href="/approvals" className="rounded-full border-2 bg-card px-2.5 py-0.5 text-xs hover:bg-accent">
                        결재하러 가기 →
                      </Link>
                    ) : null}
                    {data.pendingReviews ? (
                      <Link href="/reviews" className="rounded-full border-2 bg-card px-2.5 py-0.5 text-xs hover:bg-accent">
                        면담하러 가기 →
                      </Link>
                    ) : null}
                  </div>
                </div>
              ) : (
                beat.text
              )}
            </CosLine>
          );
        })}

        {(playing && next && next.from !== "ceo") || sending ? <TypingDots chief={chief} showAvatar={!shown.length || shown[shown.length - 1].from === "ceo"} /> : null}

        {showFinal ? (
          <CosLine chief={chief} showAvatar={false}>
            <div className="grid gap-2">
              <p>
                {data.runToday === "running"
                  ? "진행 중인 업무에도 바로 반영할게요. 결과는 오늘 보고서로 정리해 드릴게요."
                  : data.runToday === "completed"
                    ? "다음 업무 실행부터 반영할게요."
                    : data.workMode === "REAL"
                      ? `${data.startTime} 아침 회의에서 이대로 업무를 배정할게요. 좋은 하루 보내세요!`
                      : "준비 끝났어요! 업무를 시작할까요?"}
              </p>
              {canStartWorkday ? (
                <Button size="sm" className="justify-self-start" onClick={startWorkday}>
                  <PlayIcon /> 업무 시작
                </Button>
              ) : null}
            </div>
          </CosLine>
        ) : null}
      </div>

      {data.directivesUnavailable ? (
        <p className="border-t-2 px-4 py-3 text-center text-xs text-muted-foreground">
          CEO 지시를 저장하려면 마이그레이션 <code>20261201000020_ceo_directives.sql</code> 을 적용하세요.
        </p>
      ) : canTalk ? (
        <div className="grid animate-pop-in gap-2.5 border-t-2 bg-card/80 p-3 sm:p-4">
          <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="추천 지시">
            {exchanges.length === 0 ? (
              <button
                type="button"
                disabled={sending}
                onClick={() => send(null)}
                className="shrink-0 rounded-full border-2 border-dashed bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
              >
                특별한 지시 없음
              </button>
            ) : null}
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={sending}
                onClick={() => setInput(s)}
                className="shrink-0 rounded-full border-2 bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
              >
                {s}
              </button>
            ))}
          </div>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                // 한글 IME 조합 중 Enter 는 글자 확정용 — 전송하지 않는다
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder="오늘 업무 지시를 짧게 말씀해 주세요 (Enter 전송 · Shift+Enter 줄바꿈)"
              maxLength={500}
              rows={2}
              disabled={sending}
              className="min-h-12 resize-none"
              aria-label="CEO 업무 지시"
            />
            <Button type="submit" size="icon" disabled={sending || !input.trim()} aria-label="지시 보내기">
              {sending ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
            </Button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
