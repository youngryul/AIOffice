import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import { errorMessage } from "@/lib/ai/errors";
import { dateInTz, timeInTz, zonedParts } from "@/lib/time";
import type { WorkflowStage } from "@/lib/types/domain";
import { isStageDue, planRealTick, resolveSchedule, type RealPlan } from "@/lib/schedule";
import { advanceRun, setAllEmployees, startRun, RunAlreadyActiveError } from "./engine";
import type { RunRow } from "./context";

export { resolveSchedule, isStageDue };

export interface TickReport {
  company_id: string;
  action: string;
}

type SettingsRow = Pick<Tables<"aio_company_settings">, "company_id" | "timezone" | "work_mode" | "schedule" | "workdays" | "ai_enabled">;
export const TICK_SETTINGS_COLUMNS = "company_id, timezone, work_mode, schedule, workdays, ai_enabled";

export interface CompanyTickResult {
  actions: string[];
  advances: number;
  /** 이번 확인 이후의 상태 (화면 표시용) */
  plan: RealPlan | null;
  run: RunRow | null;
}

/** 지금 시각 기준 REAL MODE 판단 (DB 조회 포함) */
async function realPlanFor(db: AdminSupabase, c: SettingsRow, now: Date, running: RunRow | null): Promise<RealPlan> {
  const today = dateInTz(now, c.timezone);
  const { count } = await db.from("aio_workday_runs").select("id", { count: "exact", head: true }).eq("company_id", c.company_id).eq("run_date", today).eq("mode", "REAL");
  return planRealTick({
    schedule: resolveSchedule(c.schedule),
    nowHHMM: timeInTz(now, c.timezone),
    isWorkday: c.workdays.includes(zonedParts(now, c.timezone).weekday),
    running: running ? (running.stage as WorkflowStage) : null,
    startedToday: (count ?? 0) > 0,
  });
}

/**
 * 회사 1곳의 REAL MODE 시간표 실행. cron(/api/cron/tick)과 열려 있는 CEO 화면(/api/workday/tick)이 같이 쓴다.
 * 같은 단계를 두 곳이 동시에 실행하지 않도록 advanceRun 의 잠금(locked_until)에 맡긴다.
 * maxAdvances: 한 번에 진행할 최대 단계 수 (밀린 단계가 여러 개면 연달아 진행)
 */
export async function tickCompany(db: AdminSupabase, c: SettingsRow, maxAdvances = 1): Promise<CompanyTickResult> {
  const actions: string[] = [];
  let advances = 0;
  const now = new Date();
  const today = dateInTz(now, c.timezone);

  let { data: running } = await db.from("aio_workday_runs").select("*").eq("company_id", c.company_id).eq("status", "running").maybeSingle();

  // 전날 끝나지 않은 REAL Run 은 오늘 시간표를 막지 않도록 정리한다 (cron 이 멈췄거나 브라우저가 닫혀 있던 경우)
  if (running && running.mode === "REAL" && running.run_date < today) {
    await db
      .from("aio_workday_runs")
      .update({ status: "cancelled", locked_until: null, error: "업무일이 지나 남은 단계를 자동으로 종료했습니다." })
      .eq("id", running.id)
      .eq("status", "running");
    actions.push(`real:close-stale:${running.run_date}`);
    running = null;
  }

  if (!c.ai_enabled) return { actions, advances, plan: null, run: running };

  let plan = await realPlanFor(db, c, now, running);
  while (advances < maxAdvances) {
    if (plan.kind === "start_now") {
      await setAllEmployees(db, c.company_id, "working"); // 출근
      try {
        running = await startRun(db, c.company_id, "REAL");
        actions.push("real:start");
      } catch (err) {
        if (!(err instanceof RunAlreadyActiveError)) throw err;
        running = err.run;
      }
    } else if (plan.kind === "run_stage" && running) {
      const res = await advanceRun(db, c.company_id, running.id);
      if (!res.advanced) break; // 다른 요청이 이 단계를 실행 중
      advances++;
      actions.push(`real:advance:${plan.stage}`);
      running = res.run.status === "running" ? res.run : null;
      if (!running) {
        await setAllEmployees(db, c.company_id, "offline"); // 오늘 업무 끝 → 퇴근
        actions.push("real:done");
      }
    } else {
      if (plan.kind === "after_hours" || plan.kind === "day_off" || plan.kind === "done_today") await setAllEmployees(db, c.company_id, "offline");
      break;
    }
    plan = await realPlanFor(db, c, new Date(), running);
  }

  if (!running) {
    const { data: latest } = await db.from("aio_workday_runs").select("*").eq("company_id", c.company_id).order("started_at", { ascending: false }).limit(1).maybeSingle();
    running = latest;
  }
  return { actions, advances, plan, run: running };
}

/**
 * Cron tick (5분마다 실행 권장)
 *  - REAL MODE 회사: 업무시간에 맞춰 Run 시작 / 단계 진행 / 퇴근 처리
 *  - 모든 회사: 브라우저가 닫혀 멈춘 FAST MODE Run 을 이어서 진행
 */
export async function runSchedulerTick(db: AdminSupabase, maxAdvances = 3): Promise<TickReport[]> {
  const report: TickReport[] = [];
  let advances = 0;
  const now = new Date();

  const { data: companies } = await db.from("aio_company_settings").select(TICK_SETTINGS_COLUMNS);

  for (const c of companies ?? []) {
    if (advances >= maxAdvances) break;
    try {
      if (c.work_mode === "FAST") {
        const { data: running } = await db.from("aio_workday_runs").select("*").eq("company_id", c.company_id).eq("status", "running").maybeSingle();
        // 멈춘 FAST Run 재개 (1분 이상 아무도 진행하지 않은 경우)
        if (running && (!running.locked_until || new Date(running.locked_until) < now)) {
          const lastLog = (running.stage_log as { at?: string }[] | null)?.at(-1)?.at ?? running.started_at;
          if (now.getTime() - new Date(lastLog).getTime() > 60_000) {
            await advanceRun(db, c.company_id, running.id);
            advances++;
            report.push({ company_id: c.company_id, action: `fast:resume:${running.stage}` });
          }
        }
        continue;
      }

      const res = await tickCompany(db, c, 1);
      advances += res.advances;
      for (const action of res.actions) report.push({ company_id: c.company_id, action });
    } catch (err) {
      if (err instanceof RunAlreadyActiveError) continue;
      report.push({ company_id: c.company_id, action: `error:${errorMessage(err)}` });
    }
  }
  return report;
}
