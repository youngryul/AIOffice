"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2Icon, ClockIcon, Loader2Icon, PlayIcon, SquareIcon, XCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { STAGE_LABELS } from "@/lib/labels";
import { WORKFLOW_STAGES, type WorkflowStage } from "@/lib/types/domain";
import { cn, formatDate } from "@/lib/utils";
import type { RealPlan } from "@/lib/schedule";

export interface RunSnapshot {
  id: string;
  stage: string;
  status: string;
  error: string | null;
  stage_log: unknown;
  /** 업무일 (YYYY-MM-DD, 회사 시간대). 화면에 "마지막 실행" 날짜로 보여 준다 */
  run_date?: string;
}

interface StageLog {
  stage: WorkflowStage;
  status: "completed" | "failed";
  logs: string[];
  error?: string;
}

const VISIBLE_STAGES = WORKFLOW_STAGES.filter((s) => s !== "done");

/** 페이지의 다른 곳(아침 브리핑 등)에서 업무 시작을 요청할 때 window 에 보내는 이벤트 */
export const START_WORKDAY_EVENT = "aio:start-workday";

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `요청 실패 (${res.status})`);
  return json;
}

/** REAL MODE: 화면이 열려 있는 동안 시간표를 확인하는 간격 */
const REAL_TICK_MS = 60_000;

/** REAL MODE 현재 상태 한 줄 */
export function realPlanLabel(plan: RealPlan | null): string {
  if (!plan) return "근무 시간표 확인 중…";
  switch (plan.kind) {
    case "before_start":
      return `⏰ ${plan.at} 출근 예정`;
    case "start_now":
      return "☀️ 출근 중…";
    case "wait_stage":
      return `⏳ 다음 단계: ${STAGE_LABELS[plan.stage] ?? plan.stage} (${plan.at} 시작)`;
    case "run_stage":
      return `${STAGE_LABELS[plan.stage] ?? plan.stage} 진행 중…`;
    case "after_hours":
      return "🌙 퇴근 시간이에요. 내일 출근 시간에 다시 시작해요.";
    case "day_off":
      return "🏖️ 오늘은 쉬는 날이에요.";
    case "done_today":
      return "✅ 오늘 업무를 마쳤어요.";
  }
}

/**
 * FAST MODE 실행기: 시작 → 단계별 advance 반복 → 완료.
 * REAL MODE: 1분마다 /api/workday/tick → 근무 시간표가 된 단계만 진행 (브라우저가 cron 역할을 대신한다).
 * 각 단계가 끝날 때마다 화면(서버 컴포넌트)을 새로고침해 결과가 바로 보이게 한다.
 */
export function WorkdayRunner({
  initialRun,
  aiReady,
  compact = false,
  workMode = "FAST",
}: {
  initialRun: RunSnapshot | null;
  aiReady: boolean;
  compact?: boolean;
  workMode?: "REAL" | "FAST";
}) {
  const router = useRouter();
  const [run, setRun] = useState<RunSnapshot | null>(initialRun);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<RealPlan | null>(null);
  const stopRef = useRef(false);
  const isReal = workMode === "REAL";

  // REAL MODE: 열려 있는 동안 1분마다 시간표 확인 (단계 실행 중이면 그 요청이 끝난 뒤 다음 확인)
  useEffect(() => {
    if (!isReal || !aiReady) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      try {
        const res = await post<{ run: RunSnapshot | null; plan: RealPlan | null; actions: string[] }>("/api/workday/tick");
        if (!alive) return;
        setRun(res.run);
        setPlan(res.plan);
        if (res.actions.length) {
          if (res.actions.includes("real:start")) toast("☀️ 출근! 근무 시간표대로 업무를 진행해요.");
          if (res.actions.includes("real:done")) toast.success("오늘 업무가 끝났습니다. CEO Brief 와 결재 안건을 확인하세요!");
          router.refresh();
        }
      } catch (err) {
        if (alive) console.error("[real-mode] tick failed", err);
      } finally {
        if (alive) timer = setTimeout(() => void tick(), REAL_TICK_MS);
      }
    };
    timer = setTimeout(() => void tick(), 0);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [isReal, aiReady, router]);

  const drive = useCallback(
    async (start: RunSnapshot) => {
      setBusy(true);
      stopRef.current = false;
      let current = start;
      let idleRounds = 0;
      try {
        while (current.status === "running" && !stopRef.current) {
          const res = await post<{ run: RunSnapshot; advanced: boolean }>("/api/workday/advance", { runId: current.id });
          current = res.run;
          setRun(current);
          router.refresh();
          if (!res.advanced) {
            // 다른 요청(크론 등)이 진행 중이거나 재시도 대기 → 잠시 후 다시
            idleRounds++;
            if (idleRounds > 60) break;
            await new Promise((r) => setTimeout(r, 5000));
          } else idleRounds = 0;
        }
        if (current.status === "completed") toast.success("오늘 업무가 끝났습니다. CEO Brief 와 결재 안건을 확인하세요!");
        if (current.status === "failed") toast.error(`업무 사이클 실패: ${current.error ?? "알 수 없는 오류"}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [router],
  );

  // 페이지를 열었을 때 진행 중인 Run 이 있으면 이어서 진행
  useEffect(() => {
    // REAL MODE Run 은 시간표(위 tick)가 진행한다 — 여기서 연달아 돌리면 하루 업무가 한꺼번에 끝나 버린다
    const timer = initialRun?.status === "running" && !isReal ? setTimeout(() => void drive(initialRun), 0) : null;
    return () => {
      if (timer) clearTimeout(timer);
      stopRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start() {
    try {
      const { run: started } = await post<{ run: RunSnapshot }>("/api/workday/start");
      setRun(started);
      toast("☀️ 출근! 아침 회의를 시작합니다.");
      await drive(started);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  // 아침 브리핑의 "업무 시작" 버튼 → 이 실행기가 시작한다 (진행 중이면 무시)
  const requestStartRef = useRef<() => void>(() => {});
  useEffect(() => {
    requestStartRef.current = () => {
      if (isReal || run?.status === "running" || busy || !aiReady) return;
      void start();
    };
  });
  useEffect(() => {
    const onStart = () => requestStartRef.current();
    window.addEventListener(START_WORKDAY_EVENT, onStart);
    return () => window.removeEventListener(START_WORKDAY_EVENT, onStart);
  }, []);

  async function cancel() {
    if (!run) return;
    stopRef.current = true;
    await post("/api/workday/cancel", { runId: run.id }).catch(() => null);
    setRun({ ...run, status: "cancelled" });
    router.refresh();
  }

  const running = run?.status === "running";
  const logs = ((run?.stage_log as StageLog[] | null) ?? []).filter(Boolean);
  const currentIdx = run ? WORKFLOW_STAGES.indexOf(run.stage as WorkflowStage) : -1;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {isReal ? (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 bg-card px-3 py-1.5 text-sm">
              {plan?.kind === "run_stage" || plan?.kind === "start_now" ? <Loader2Icon className="size-4 animate-spin" /> : <ClockIcon className="size-4 text-primary" />}
              <b className="text-xs text-muted-foreground">REAL MODE</b> {aiReady ? realPlanLabel(plan) : "OPENAI_API_KEY 설정 필요"}
            </span>
            {running ? (
              <Button variant="ghost" size="sm" onClick={cancel}>
                <SquareIcon /> 오늘 업무 중단
              </Button>
            ) : null}
          </>
        ) : running ? (
          <>
            <Button disabled>
              <Loader2Icon className="animate-spin" /> {STAGE_LABELS[run.stage as WorkflowStage] ?? run.stage} 진행 중…
            </Button>
            {!busy ? (
              <Button variant="outline" onClick={() => drive(run)}>
                이어서 진행
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={cancel}>
              <SquareIcon /> 중단
            </Button>
          </>
        ) : (
          <Button onClick={start} disabled={!aiReady || busy} title={aiReady ? undefined : "OPENAI_API_KEY 설정 필요"}>
            <PlayIcon /> 오늘 업무 실행 (FAST MODE)
          </Button>
        )}
        {run && !running ? (
          <span className="text-xs text-muted-foreground">
            마지막 실행: {run.run_date ? `${formatDate(`${run.run_date}T12:00:00Z`, { month: "long", day: "numeric", weekday: "short" })} · ` : ""}
            {run.status === "completed" ? "✅ 완료" : run.status === "failed" ? "❌ 실패" : "⏹ 중단"}
          </span>
        ) : null}
      </div>

      {run && !compact ? (
        <ol className="grid gap-1.5 sm:grid-cols-7" aria-label="업무 사이클 진행 단계">
          {VISIBLE_STAGES.map((s, i) => {
            const log = [...logs].reverse().find((l) => l.stage === s);
            const done = run.status === "completed" || i < currentIdx;
            const active = running && i === currentIdx;
            const failed = !running && run.status === "failed" && i === currentIdx;
            return (
              <li
                key={s}
                className={cn(
                  "rounded-lg border px-2.5 py-2 text-xs",
                  done && "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/50",
                  active && "border-primary bg-accent",
                  failed && "border-rose-300 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/50",
                )}
                title={log?.logs.join("\n") || log?.error}
              >
                <div className="flex items-center gap-1 font-medium">
                  {done ? <CheckCircle2Icon className="size-3.5 text-emerald-600" /> : active ? <Loader2Icon className="size-3.5 animate-spin" /> : failed ? <XCircleIcon className="size-3.5 text-rose-600" /> : <span className="size-3.5 rounded-full border" />}
                  {STAGE_LABELS[s]}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      {run && !compact && logs.length ? (
        <details className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium">업무 로그 ({logs.length})</summary>
          <ul className="mt-2 grid gap-1">
            {logs.map((l, i) => (
              <li key={i}>
                <b>{STAGE_LABELS[l.stage] ?? l.stage}</b> {l.status === "failed" ? `❌ ${l.error}` : ""}
                {l.logs.map((m, j) => (
                  <div key={j} className="pl-3 text-muted-foreground">
                    {m}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {run?.status === "failed" && run.error ? <p className="text-xs text-rose-600">오류: {run.error}</p> : null}
    </div>
  );
}
