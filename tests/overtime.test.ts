import { describe, expect, it } from "vitest";
import {
  MAX_OVERTIME_ITEMS,
  MAX_TASK_RETRIES,
  collectLeftovers,
  overtimeDecisionPrompt,
  overtimeWorkPrompt,
  parseOvertime,
  pickOvertimeItems,
  type LeftoverTaskRow,
} from "@/lib/agents/prompts/overtime";

const task = (t: Partial<LeftoverTaskRow>): LeftoverTaskRow => ({
  id: "t",
  assigned_employee: "me",
  title: "업무",
  description: null,
  priority: "medium",
  status: "TODO",
  retry_count: 0,
  last_error: null,
  keywords: [],
  ...t,
});

describe("collectLeftovers", () => {
  it("keeps only my unfinished tasks, most urgent first", () => {
    const items = collectLeftovers(
      "me",
      [
        task({ id: "low", priority: "low" }),
        task({ id: "done", status: "DONE" }),
        task({ id: "review", status: "REVIEW" }),
        task({ id: "other", assigned_employee: "you" }),
        task({ id: "urgent", priority: "urgent", status: "WORKING" }),
        task({ id: "failed", status: "FAILED", last_error: "timeout" }),
        task({ id: "gaveup", status: "FAILED", retry_count: MAX_TASK_RETRIES }),
      ],
      [],
    );
    expect(items.map((i) => (i.kind === "task" ? i.taskId : i.title))).toEqual(["urgent", "failed", "low"]);
  });

  it("adds my team chat action items once, after tasks", () => {
    const items = collectLeftovers("me", [task({ id: "a" })], [
      { title: "방1", action_items: [{ employee_id: "me", name: "나", task: "초안 공유" }, { employee_id: "you", name: "너", task: "검토" }] },
      { title: "방2", action_items: [{ employee_id: "me", name: "나", task: " 초안 공유 " }, { employee_id: "me", name: "나", task: " " }] },
    ]);
    expect(items).toEqual([expect.objectContaining({ kind: "task", taskId: "a" }), { kind: "chat", roomTitle: "방1", title: "초안 공유" }]);
  });

  it("returns nothing when everything is done (→ no AI call, 정시 퇴근)", () => {
    expect(collectLeftovers("me", [task({ status: "DONE" })], [])).toEqual([]);
  });
});

describe("pickOvertimeItems", () => {
  const leftovers = collectLeftovers("me", [task({ id: "a" }), task({ id: "b" }), task({ id: "c" })], []);

  it("going home picks nothing", () => {
    expect(pickOvertimeItems({ stay_late: false, item_indexes: [0] }, leftovers)).toEqual([]);
  });

  it("drops invalid and duplicate indexes and caps the count", () => {
    const picked = pickOvertimeItems({ stay_late: true, item_indexes: [2, 2, 9, -1, 0.5, 0, 1] }, leftovers);
    expect(picked).toHaveLength(MAX_OVERTIME_ITEMS);
    expect(picked.map((p) => (p.kind === "task" ? p.taskId : ""))).toEqual(["c", "a"]);
  });
});

describe("prompts", () => {
  it("decision prompt lists leftovers with status and failure reason", () => {
    const leftovers = collectLeftovers("me", [task({ title: "경쟁사 조사", status: "FAILED", last_error: "검색 실패", priority: "high" })], [
      { title: "방", action_items: [{ employee_id: "me", name: "나", task: "요약 공유" }] },
    ]);
    const p = overtimeDecisionPrompt({ endTime: "17:00", leftovers, doneToday: ["아침 조사"] });
    expect(p).toContain("퇴근 시간(17:00)");
    expect(p).toContain("[0] (오늘 업무 · 우선순위 high · 실패함) 경쟁사 조사 — 실패 이유: 검색 실패");
    expect(p).toContain('[1] (직원 톡방 "방" 에서 하기로 한 일) 요약 공유');
    expect(p).toContain("- 아침 조사");
  });

  it("work prompt carries the task and the previous error", () => {
    const [item] = collectLeftovers("me", [task({ title: "보고서", description: "정리", last_error: "timeout" })], []);
    const p = overtimeWorkPrompt(item);
    expect(p).toContain("업무: 보고서");
    expect(p).toContain("앞서 실패한 이유: timeout");
  });
});

describe("parseOvertime", () => {
  it("round-trips stored output and rejects junk", () => {
    const stored = { result_title: "t", summary: "s", result: "r", completed: false, remaining: "내일", reason: "급함", source: "chat" as const };
    expect(parseOvertime(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(parseOvertime(null)).toBeNull();
    expect(parseOvertime({ result_title: "x" })).toBeNull();
  });
});
