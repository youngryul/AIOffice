import { describe, expect, it } from "vitest";
import { isStageDue, planRealTick, stageStartTime } from "@/lib/schedule";
import { DEFAULT_SCHEDULE } from "@/lib/types/domain";

const base = { schedule: DEFAULT_SCHEDULE, isWorkday: true, running: null, startedToday: false } as const;

describe("REAL MODE 시간표 (planRealTick)", () => {
  it("waits for the start time, then starts once", () => {
    expect(planRealTick({ ...base, nowHHMM: "08:59" })).toEqual({ kind: "before_start", at: "09:00" });
    expect(planRealTick({ ...base, nowHHMM: "09:00" })).toEqual({ kind: "start_now" });
    expect(planRealTick({ ...base, nowHHMM: "10:00", startedToday: true })).toEqual({ kind: "done_today" });
  });

  it("runs a stage only when its time has come", () => {
    expect(planRealTick({ ...base, nowHHMM: "09:05", running: "morning_meeting" })).toEqual({ kind: "wait_stage", stage: "morning_meeting", at: "09:10" });
    expect(planRealTick({ ...base, nowHHMM: "09:10", running: "morning_meeting" })).toEqual({ kind: "run_stage", stage: "morning_meeting" });
    expect(planRealTick({ ...base, nowHHMM: "09:45", running: "team_review" })).toEqual({ kind: "wait_stage", stage: "team_review", at: "11:00" });
    // 콘텐츠 다음 개발 · 디자인 단계는 같은 시각 → 바로 이어서
    expect(planRealTick({ ...base, nowHHMM: "13:20", running: "build_design" })).toEqual({ kind: "run_stage", stage: "build_design" });
  });

  it("runs overtime at the end time, after the CEO report", () => {
    expect(stageStartTime("overtime", DEFAULT_SCHEDULE)).toBe(DEFAULT_SCHEDULE.end);
    expect(isStageDue("overtime", DEFAULT_SCHEDULE, DEFAULT_SCHEDULE.ceo_report)).toBe(DEFAULT_SCHEDULE.ceo_report >= DEFAULT_SCHEDULE.end);
    expect(planRealTick({ ...base, nowHHMM: DEFAULT_SCHEDULE.end, running: "overtime" })).toEqual({ kind: "run_stage", stage: "overtime" });
  });

  it("finishes a running day even after hours or on a day off", () => {
    expect(planRealTick({ ...base, nowHHMM: "18:00", running: "executive_summary" })).toEqual({ kind: "run_stage", stage: "executive_summary" });
    expect(planRealTick({ ...base, nowHHMM: "18:00", isWorkday: false, running: "executive_summary" })).toEqual({ kind: "run_stage", stage: "executive_summary" });
  });

  it("does not start after hours or on days off", () => {
    expect(planRealTick({ ...base, nowHHMM: "17:00" })).toEqual({ kind: "after_hours" });
    expect(planRealTick({ ...base, nowHHMM: "10:00", isWorkday: false })).toEqual({ kind: "day_off" });
  });

  it("stage times follow the company schedule", () => {
    const schedule = { ...DEFAULT_SCHEDULE, research: "10:15" };
    expect(stageStartTime("research", schedule)).toBe("10:15");
    expect(isStageDue("research", schedule, "10:14")).toBe(false);
    expect(isStageDue("research", schedule, "10:15")).toBe(true);
    expect(stageStartTime("done", schedule)).toBeNull();
  });
});
