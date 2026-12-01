import { describe, expect, it } from "vitest";
import {
  directiveAckPrompt,
  formatDirectivesForEmployee,
  formatDirectivesForMeeting,
  parseTeamNotes,
  type DirectiveForPrompt,
} from "@/lib/agents/prompts/directive";

const TZ = "Asia/Seoul";
const directives: DirectiveForPrompt[] = [
  {
    content: "오늘은 AI 에이전트 소식 위주로 봐 주세요",
    createdAt: "2026-12-01T00:05:00Z", // 09:05 KST
    teamNotes: [
      { employee_id: "e1", note: "에이전트 프레임워크 업데이트를 먼저 조사" },
      { employee_id: "e2", note: "에이전트 주제로 캐러셀 기획" },
    ],
  },
];

describe("parseTeamNotes", () => {
  it("keeps only well-formed notes", () => {
    expect(parseTeamNotes([{ employee_id: "a", note: " x " }, { employee_id: 1, note: "y" }, { employee_id: "b", note: "  " }, null, "z"])).toEqual([
      { employee_id: "a", note: "x" },
    ]);
    expect(parseTeamNotes({})).toEqual([]);
  });
});

describe("formatDirectivesForEmployee", () => {
  it("returns null when there is no directive", () => {
    expect(formatDirectivesForEmployee([], "e1", TZ)).toBeNull();
  });

  it("includes the directive, local time, and only this employee's note", () => {
    const text = formatDirectivesForEmployee(directives, "e1", TZ)!;
    expect(text).toContain("오늘 CEO 업무 지시");
    expect(text).toContain("(09:05)");
    expect(text).toContain("AI 에이전트 소식 위주로");
    expect(text).toContain("나에게 해당: 에이전트 프레임워크 업데이트를 먼저 조사");
    expect(text).not.toContain("캐러셀");
  });

  it("works without an employee (no personal note)", () => {
    expect(formatDirectivesForEmployee(directives, null, TZ)).not.toContain("나에게 해당");
  });
});

describe("formatDirectivesForMeeting", () => {
  it("lists per-employee notes by name, skipping unknown employees", () => {
    const text = formatDirectivesForMeeting(directives, new Map([["e2", "윤하늘"]]), TZ);
    expect(text).toContain("윤하늘: 에이전트 주제로 캐러셀 기획");
    expect(text).not.toContain("프레임워크");
  });

  it("says so when there is no directive", () => {
    expect(formatDirectivesForMeeting([], new Map(), TZ)).toBe("(오늘 CEO 지시 없음)");
  });
});

describe("directiveAckPrompt", () => {
  it("includes the directive, earlier directives, and the employee index list", () => {
    const text = directiveAckPrompt({ directive: "숏폼 위주로", employeesList: "[0] 이도윤 — 리서처", earlierToday: ["에이전트 위주로"] });
    expect(text).toContain("숏폼 위주로");
    expect(text).toContain("오늘 앞서 내린 지시");
    expect(text).toContain("[0] 이도윤");
  });

  it("omits the earlier section when empty", () => {
    expect(directiveAckPrompt({ directive: "x", employeesList: "[0] a", earlierToday: [] })).not.toContain("오늘 앞서 내린 지시");
  });
});
