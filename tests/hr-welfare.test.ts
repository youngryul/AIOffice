import { describe, expect, it } from "vitest";
import {
  CONDITION_DELTAS,
  CONDITION_RULES,
  addDays,
  applyDelta,
  clampStat,
  conditionMemo,
  conditionPrompt,
  endOfDayVerdict,
  findHrRisks,
  isOnLeave,
  nextWorkday,
  parseHrRisks,
} from "@/lib/agents/condition";
import { EVENT_CATALOG, anniversaryDays, eventEffects, eventTurnPrompt } from "@/lib/agents/prompts/company-event";
import { hrProposalApproval, hrReportPrompt, planHrProposals, type HrEmployeeLine } from "@/lib/agents/prompts/hr";
import { buildInstructions } from "@/lib/agents/prompts/base";
import { HrReportSchema } from "@/lib/agents/schemas";
import { ROLE_CATALOG, isSupportRole } from "@/lib/agents/roles";
import { DEFAULT_SCHEDULE, WORKFLOW_STAGES } from "@/lib/types/domain";
import { stageStartTime } from "@/lib/schedule";

describe("condition", () => {
  it("clamps stats to 0..100", () => {
    expect(clampStat(130)).toBe(100);
    expect(clampStat(-5)).toBe(0);
    expect(applyDelta({ stamina: 10, morale: 95 }, { stamina: -15, morale: 15 })).toEqual({ stamina: 0, morale: 100 });
  });

  it("overtime tires people out and rest recovers", () => {
    expect(CONDITION_DELTAS.overtime.stamina).toBeLessThan(0);
    expect(CONDITION_DELTAS.onTime.stamina).toBeGreaterThan(0);
    expect(CONDITION_DELTAS.leaveDay.stamina).toBeGreaterThan(Math.abs(CONDITION_DELTAS.overtime.stamina));
  });

  it("decides resign before burnout at the end of the day", () => {
    expect(endOfDayVerdict({ stamina: 10, morale: 5 })).toBe("resign");
    expect(endOfDayVerdict({ stamina: CONDITION_RULES.burnoutStamina, morale: 50 })).toBe("burnout");
    expect(endOfDayVerdict({ stamina: 60, morale: 60 })).toBeNull();
  });

  it("only mentions condition in prompts when it matters", () => {
    expect(conditionPrompt({ stamina: 70, morale: 60 })).toBeNull();
    expect(conditionPrompt({ stamina: 30, morale: 60 })).toContain("지쳐");
    expect(conditionPrompt({ stamina: 70, morale: 20 })).toContain("의욕");
    expect(conditionPrompt({ stamina: 30, morale: 20 })).toContain("품질 기준은 그대로");
    expect(conditionMemo({ stamina: 30, morale: 70 })).toContain("가벼운 업무");
    expect(conditionMemo({ stamina: 70, morale: 70 })).toBe("");
  });

  it("puts the condition line into system instructions", () => {
    const base = { name: "민지", role: "market_researcher" as const, position: "associate" as const, personality: null, specialty: [], interests: [], system_prompt: null };
    expect(buildInstructions({ ...base, stamina: 20, morale: 70 }, "2026-12-03")).toContain("[오늘 컨디션]");
    expect(buildInstructions(base, "2026-12-03")).not.toContain("[오늘 컨디션]");
  });

  it("handles leave dates and workdays", () => {
    expect(isOnLeave("2026-12-03", "2026-12-03")).toBe(true);
    expect(isOnLeave("2026-12-02", "2026-12-03")).toBe(false);
    expect(isOnLeave(null, "2026-12-03")).toBe(false);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    // 2026-12-04 는 금요일 → 다음 근무일(월~금)은 12-07 월요일
    expect(nextWorkday("2026-12-04", [1, 2, 3, 4, 5])).toBe("2026-12-07");
    expect(nextWorkday("2026-12-04", [])).toBe("2026-12-05");
  });

  it("finds HR risks from numbers", () => {
    const risks = findHrRisks({
      employees: [
        { id: "a", name: "민지", stamina: 30, morale: 80, overtimes7d: 3 },
        { id: "b", name: "준호", stamina: 90, morale: 20, overtimes7d: 0 },
        { id: "c", name: "서연", stamina: 90, morale: 90, overtimes7d: 0 },
      ],
      conflicts: [
        { a: "b", b: "c", affinity: -6 },
        { a: "a", b: "c", affinity: -2 },
      ],
    });
    expect(risks.map((r) => r.kind).sort()).toEqual(["burnout", "conflict", "overwork", "resign"]);
    expect(parseHrRisks(JSON.parse(JSON.stringify(risks)))).toHaveLength(4);
    expect(parseHrRisks([{ kind: "nope", name: "x", detail: "y" }, null])).toEqual([]);
  });
});

describe("HR manager", () => {
  it("is a support role that does not get daily work", () => {
    expect(isSupportRole("hr_manager")).toBe(true);
    expect(isSupportRole("chief_of_staff")).toBe(true);
    expect(isSupportRole("developer")).toBe(false);
    expect(ROLE_CATALOG.hr_manager.department).toBe("operations");
  });

  const lines: HrEmployeeLine[] = [
    { id: "a", name: "민지", title: "리서처", stamina: 25, morale: 60, overtimes7d: 3, activeWarnings: 0, onLeave: false },
    { id: "b", name: "준호", title: "마케터", stamina: 80, morale: 25, overtimes7d: 0, activeWarnings: 2, onLeave: true },
  ];
  const leave = (i: number) => ({ kind: "leave" as const, employee_index: i, event_kind: "none" as const, title: "연차", reason: "지침" });
  const event = (k: "dinner" | "workshop" | "quiz" | "mvp") => ({ kind: "event" as const, employee_index: -1, event_kind: k, title: "행사", reason: "사기" });

  it("plans only valid proposals", () => {
    const plans = planHrProposals({ proposals: [leave(0), leave(0), leave(1), leave(9), event("workshop"), event("dinner"), event("quiz")] }, lines, 40);
    // 같은 직원 중복 · 연차 중인 직원 · 잘못된 번호 · 포인트 초과(워크숍 50) 제외, 행사는 1개
    expect(plans).toEqual([
      { kind: "leave", employeeId: "a", eventKind: null, title: "연차", reason: "지침" },
      { kind: "event", employeeId: null, eventKind: "dinner", title: "행사", reason: "사기" },
    ]);
  });

  it("caps proposals at three", () => {
    const many = [{ ...lines[0] }, { ...lines[0], id: "c" }, { ...lines[0], id: "d" }, { ...lines[0], id: "e" }];
    expect(planHrProposals({ proposals: [leave(0), leave(1), leave(2), leave(3)] }, many, 0)).toHaveLength(3);
  });

  it("writes approval text with the upside and downside", () => {
    const body = hrProposalApproval({ kind: "event", employeeId: null, eventKind: "dinner", title: "회식", reason: "사기 저하" }, null);
    expect(body.impact).toContain(EVENT_CATALOG.dinner.upside);
    expect(body.cost).toContain(`${EVENT_CATALOG.dinner.cost}`);
    expect(hrProposalApproval({ kind: "leave", employeeId: "a", eventKind: null, title: "연차", reason: "지침" }, "민지").summary).toContain("민지");
  });

  it("builds the report prompt with real numbers", () => {
    const prompt = hrReportPrompt({ employees: lines, risks: [], welfarePoints: 40, recentEvents: [] });
    expect(prompt).toContain("[0] 민지 — 리서처 · 체력 25 · 사기 60 · 최근 7일 야근 3회");
    expect(prompt).toContain("지금 연차 중");
    expect(prompt).toContain("복지 포인트 40점");
    expect(HrReportSchema.parse({ summary: "s", proposals: [leave(0)] }).proposals).toHaveLength(1);
  });
});

describe("company events", () => {
  const none = () => 0;

  it("dinner lifts morale and bonds but costs stamina", () => {
    const fx = eventEffects("dinner", ["a", "b", "c"], null, none);
    expect(fx.condition.every((c) => c.morale > 0 && c.stamina < 0)).toBe(true);
    expect(fx.pairs).toHaveLength(3);
  });

  it("MVP rewards the winner and makes others a bit jealous", () => {
    const fx = eventEffects("mvp", ["a", "b"], "a", none);
    expect(fx.condition.find((c) => c.employeeId === "a")!.morale).toBe(20);
    expect(fx.condition.find((c) => c.employeeId === "b")!.morale).toBeLessThan(0);
    expect(fx.pairs).toEqual([]);
  });

  it("workshop repairs conflicts more", () => {
    const fx = eventEffects("workshop", ["a", "b", "c"], null, (x, y) => (x === "a" && y === "b" ? -6 : 1));
    expect(fx.pairs.find((p) => p.a === "a" && p.b === "b")!.delta).toBe(4);
    expect(fx.pairs.find((p) => p.a === "a" && p.b === "c")!.delta).toBe(2);
  });

  it("anniversary bonds everyone with the honoree", () => {
    const fx = eventEffects("anniversary", ["a", "b", "c"], "a", none);
    expect(fx.pairs.map((p) => `${p.a}${p.b}`).sort()).toEqual(["ab", "ac"]);
    expect(fx.condition.find((c) => c.employeeId === "a")!.morale).toBe(15);
  });

  it("detects 30-day anniversaries", () => {
    expect(anniversaryDays("2026-11-03T09:00:00Z", "2026-12-03")).toBe(30);
    expect(anniversaryDays("2026-11-04T09:00:00Z", "2026-12-03")).toBeNull();
    expect(anniversaryDays("2026-12-03T09:00:00Z", "2026-12-03")).toBeNull();
  });

  it("every plannable event has a cost and the anniversary is free", () => {
    for (const e of Object.values(EVENT_CATALOG)) {
      if (e.plannable) expect(e.cost).toBeGreaterThan(0);
    }
    expect(EVENT_CATALOG.anniversary.cost).toBe(0);
    expect(EVENT_CATALOG.anniversary.plannable).toBe(false);
  });

  it("event prompt has the scene and guardrails", () => {
    const p = eventTurnPrompt({ kind: "dinner", title: "🍻 회식", honoree: null, personality: null, members: [{ name: "민지", title: "리서처", relation: null }], lines: [], opening: true });
    expect(p).toContain(EVENT_CATALOG.dinner.scene);
    expect(p).toContain("지어내지 않는다");
  });
});

describe("workday stages", () => {
  it("runs company event and HR review after overtime, at the end of the day", () => {
    const i = WORKFLOW_STAGES.indexOf("overtime");
    expect(WORKFLOW_STAGES.slice(i, i + 4)).toEqual(["overtime", "company_event", "hr_review", "done"]);
    expect(stageStartTime("company_event", DEFAULT_SCHEDULE)).toBe(DEFAULT_SCHEDULE.end);
    expect(stageStartTime("hr_review", DEFAULT_SCHEDULE)).toBe(DEFAULT_SCHEDULE.end);
  });
});
