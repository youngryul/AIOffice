import { DEFAULT_SCHEDULE, type WorkSchedule, type WorkflowStage } from "@/lib/types/domain";
import { minutesOf } from "@/lib/time";

/** company_settings.schedule(jsonb) → 기본값으로 보정된 근무 시간표 */
export function resolveSchedule(raw: unknown): WorkSchedule {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<WorkSchedule>;
  const out = { ...DEFAULT_SCHEDULE };
  for (const key of Object.keys(DEFAULT_SCHEDULE) as (keyof WorkSchedule)[]) {
    const v = s[key];
    if (typeof v === "string" && /^\d{2}:\d{2}$/.test(v)) out[key] = v;
  }
  return out;
}

type ActiveStage = Exclude<WorkflowStage, "done">;

/** REAL MODE 에서 각 단계가 실행되는 업무시간 (company_settings.schedule 키) */
export const STAGE_SCHEDULE_KEY: Record<ActiveStage, keyof WorkSchedule> = {
  morning_meeting: "morning_meeting",
  research: "research",
  team_review: "team_review",
  // 팀 검토가 끝나면 바로 이어서 (별도 시간표 없음)
  team_chat: "team_review",
  // 점심시간에 직원끼리 사담
  small_talk: "lunch",
  analysis: "content",
  content: "content",
  // 콘텐츠 기획이 끝나면 바로 이어서 (별도 시간표 없음)
  build_design: "content",
  executive_meeting: "executive_meeting",
  executive_summary: "ceo_report",
  // 퇴근 시간에 남은 일이 있는 직원만 야근
  overtime: "end",
  // 퇴근 후 회사 행사 (회식 등), 이어서 하루 컨디션 정리 · 주간 인사 보고
  company_event: "end",
  hr_review: "end",
};

/** REAL MODE: 이 단계를 실행할 시각 (HH:MM) */
export function stageStartTime(stage: WorkflowStage, schedule: WorkSchedule): string | null {
  return stage === "done" ? null : schedule[STAGE_SCHEDULE_KEY[stage]];
}

/** REAL MODE: 지금 이 단계를 실행할 시간이 되었는가 */
export function isStageDue(stage: WorkflowStage, schedule: WorkSchedule, nowHHMM: string): boolean {
  const at = stageStartTime(stage, schedule);
  return at !== null && minutesOf(nowHHMM) >= minutesOf(at);
}

export type RealPlan =
  | { kind: "before_start"; at: string }
  | { kind: "start_now" }
  | { kind: "wait_stage"; stage: WorkflowStage; at: string }
  | { kind: "run_stage"; stage: WorkflowStage }
  | { kind: "after_hours" }
  | { kind: "day_off" }
  | { kind: "done_today" };

/**
 * REAL MODE 시간표 판단 (순수 함수 — cron · 화면 · API 가 모두 이 규칙을 쓴다).
 *  - running: 오늘 진행 중인 Run 의 현재 단계 (없으면 null)
 *  - startedToday: 오늘 REAL Run 을 이미 시작했는가 (완료 · 실패 · 중단 포함)
 */
export function planRealTick(params: {
  schedule: WorkSchedule;
  nowHHMM: string;
  isWorkday: boolean;
  running: WorkflowStage | null;
  startedToday: boolean;
}): RealPlan {
  const { schedule, nowHHMM, isWorkday, running, startedToday } = params;
  // 진행 중인 Run 은 퇴근 시간이 지나도 남은 단계를 마친다 (보고서까지 끝내고 퇴근)
  if (running) return isStageDue(running, schedule, nowHHMM) ? { kind: "run_stage", stage: running } : { kind: "wait_stage", stage: running, at: stageStartTime(running, schedule)! };
  if (!isWorkday) return { kind: "day_off" };
  if (startedToday) return { kind: "done_today" };
  const now = minutesOf(nowHHMM);
  if (now < minutesOf(schedule.start)) return { kind: "before_start", at: schedule.start };
  if (now >= minutesOf(schedule.end)) return { kind: "after_hours" };
  return { kind: "start_now" };
}
