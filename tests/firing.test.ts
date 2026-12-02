import { describe, expect, it } from "vitest";
import { FIRING_RULES, firingCause } from "@/lib/agents/scoring";

const enoughData = { finishedTasks: FIRING_RULES.minFinishedTasks, tenureDays: FIRING_RULES.minTenureDays };

describe("firingCause", () => {
  it("경고가 기준 횟수에 닿으면 해고", () => {
    expect(firingCause({ activeWarnings: FIRING_RULES.maxWarnings })).toBe("warnings");
    expect(firingCause({ activeWarnings: FIRING_RULES.maxWarnings - 1 })).toBeNull();
  });

  it("데이터가 충분할 때 종합 성과가 기준 미만이면 해고", () => {
    expect(firingCause({ activeWarnings: 0, overall: FIRING_RULES.minOverall - 1, ...enoughData })).toBe("low_score");
    expect(firingCause({ activeWarnings: 0, overall: FIRING_RULES.minOverall, ...enoughData })).toBeNull();
  });

  it("끝난 업무가 적거나 입사 직후면 점수가 낮아도 해고하지 않는다", () => {
    expect(firingCause({ activeWarnings: 0, overall: 0, finishedTasks: FIRING_RULES.minFinishedTasks - 1, tenureDays: 30 })).toBeNull();
    expect(firingCause({ activeWarnings: 0, overall: 0, finishedTasks: 20, tenureDays: FIRING_RULES.minTenureDays - 1 })).toBeNull();
  });

  it("경고 누적이 성과 미달보다 우선한다", () => {
    expect(firingCause({ activeWarnings: FIRING_RULES.maxWarnings, overall: 0, ...enoughData })).toBe("warnings");
  });
});
