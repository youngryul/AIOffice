import { describe, expect, it } from "vitest";
import {
  PROMOTION_POLICY,
  SALARY_BANDS,
  bandPosition,
  evaluateEmployees,
  gradeFor,
  monthlyPayroll,
  promotionCheck,
  promotionSalary,
  raisedSalary,
  salaryOf,
} from "@/lib/agents/career";
import { normalizeInterview, parseEvaluation, parseTranscript, promotionApproval, salaryReviewApproval } from "@/lib/agents/prompts/hr-interview";
import { HrInterviewSchema } from "@/lib/agents/schemas";
import { POSITIONS } from "@/lib/types/domain";

describe("salary bands", () => {
  it("bands go up with position and start inside the band", () => {
    for (let i = 0; i < POSITIONS.length; i++) {
      const b = SALARY_BANDS[POSITIONS[i]];
      expect(b.min).toBeLessThanOrEqual(b.start);
      expect(b.start).toBeLessThanOrEqual(b.max);
      if (i > 0) expect(b.start).toBeGreaterThan(SALARY_BANDS[POSITIONS[i - 1]].start);
    }
  });

  it("falls back to the position start salary", () => {
    expect(salaryOf({ salary: null, position: "senior" })).toBe(SALARY_BANDS.senior.start);
    expect(salaryOf({ salary: 5000, position: "senior" })).toBe(5000);
    expect(bandPosition(SALARY_BANDS.senior.min, "senior")).toBe(0);
    expect(bandPosition(SALARY_BANDS.senior.max + 500, "senior")).toBe(100);
    expect(monthlyPayroll([1200, 2400])).toBe(300);
  });
});

describe("grades & raises", () => {
  it("maps overall to grades and warnings lower the grade", () => {
    expect(gradeFor(95)).toBe("S");
    expect(gradeFor(82)).toBe("A");
    expect(gradeFor(70)).toBe("B");
    expect(gradeFor(50)).toBe("C");
    expect(gradeFor(10)).toBe("D");
    expect(gradeFor(95, 1)).toBe("A");
    expect(gradeFor(95, 9)).toBe("D");
  });

  it("raises salary but never above the band max", () => {
    expect(raisedSalary(3600, "associate", "A")).toEqual({ salary: 3850, capped: false });
    expect(raisedSalary(4300, "associate", "S")).toEqual({ salary: SALARY_BANDS.associate.max, capped: true });
    expect(raisedSalary(3600, "associate", "D").salary).toBe(3600);
  });

  it("defers evaluation for new or idle employees", () => {
    const [newbie, veteran] = evaluateEmployees([
      { id: "a", name: "A", position: "associate", salary: 3600, overall: 90, activeWarnings: 0, finishedTasks: 1, tenureDays: 3 },
      { id: "b", name: "B", position: "associate", salary: 3600, overall: 90, activeWarnings: 1, finishedTasks: 6, tenureDays: 20 },
    ]);
    expect(newbie.grade).toBeNull();
    expect(newbie.salary_after).toBe(3600);
    expect(veteran.grade).toBe("A");
    expect(veteran.salary_after).toBeGreaterThan(3600);
  });
});

describe("promotion policy", () => {
  const great = { daysInPosition: 100, overall: 95, approvalRate: 95, accuracy: 95, completedTasks: 50, activeWarnings: 0 };

  it("gets stricter at higher positions", () => {
    expect(PROMOTION_POLICY.director!.minOverall).toBeGreaterThan(PROMOTION_POLICY.intern!.minOverall);
    expect(PROMOTION_POLICY.director!.minDaysInPosition).toBeGreaterThan(PROMOTION_POLICY.intern!.minDaysInPosition);
  });

  it("requires every criterion and blocks the top position", () => {
    expect(promotionCheck("associate", great)).toMatchObject({ next: "senior", eligible: true });
    const short = promotionCheck("associate", { ...great, daysInPosition: 3 });
    expect(short.eligible).toBe(false);
    expect(short.criteria.find((c) => !c.ok)?.key).toBe("minDaysInPosition");
    expect(promotionCheck("associate", { ...great, activeWarnings: 1 }).eligible).toBe(false);
    expect(promotionCheck("executive", great)).toEqual({ next: null, criteria: [], eligible: false });
  });

  it("promotion salary is at least the next band start", () => {
    expect(promotionSalary(3200, "senior")).toBe(SALARY_BANDS.senior.start);
    expect(promotionSalary(4400, "senior")).toBe(4750);
  });
});

describe("hr interview helpers", () => {
  const out = HrInterviewSchema.parse({
    dialogue: [
      { speaker: "hr", text: " 요즘 어때요? " },
      { speaker: "employee", text: "" },
    ],
    summary: "",
    concern: "  ",
    hr_opinion: "추천합니다",
    recommendation: "support",
  });

  it("normalizes recommendation by interview kind", () => {
    expect(normalizeInterview("promotion", out).recommendation).toBe("promote");
    expect(normalizeInterview("care", { ...out, recommendation: "promote" }).recommendation).toBe("support");
    const n = normalizeInterview("care", out);
    expect(n.dialogue).toEqual([{ speaker: "hr", text: "요즘 어때요?" }]);
    expect(n.concern).toBeNull();
    expect(n.summary).toBeTruthy();
    expect(parseTranscript(n.dialogue)).toEqual(n.dialogue);
    expect(parseTranscript([{ speaker: "x", text: 1 }])).toEqual([]);
  });

  it("builds approval bodies", () => {
    const check = promotionCheck("associate", { daysInPosition: 30, overall: 90, approvalRate: 90, accuracy: 90, completedTasks: 10, activeWarnings: 0 });
    const body = promotionApproval({ name: "민지", position: "associate", next: "senior", salaryBefore: 3600, salaryAfter: 4600, check, interview: normalizeInterview("promotion", out) });
    expect(body.title).toContain("사원 → 대리");
    expect(body.cost).toContain("4,600만원");

    const results = evaluateEmployees([{ id: "b", name: "B", position: "associate", salary: 3600, overall: 85, activeWarnings: 0, finishedTasks: 6, tenureDays: 20 }]);
    expect(salaryReviewApproval(results)?.title).toContain("1명");
    expect(salaryReviewApproval(evaluateEmployees([{ id: "c", name: "C", position: "associate", salary: 3600, overall: 10, activeWarnings: 0, finishedTasks: 6, tenureDays: 20 }]))).toBeNull();
    expect(parseEvaluation(JSON.parse(JSON.stringify(results)))).toEqual(results);
  });
});
