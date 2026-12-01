import { describe, expect, it } from "vitest";
import type { ChatRoomProposal } from "@/lib/agents/schemas";
import {
  MAX_ROOMS_PER_DAY,
  MAX_ROOM_MEMBERS,
  chatConclusionPrompt,
  chatTurnPrompt,
  formatChatsForPrompt,
  parseActionItems,
  planRooms,
  roomProposalPrompt,
  toStoredActionItems,
} from "@/lib/agents/prompts/team-chat";

const proposal = (p: Partial<ChatRoomProposal>): ChatRoomProposal => ({
  need_room: true,
  title: "콘텐츠 방향 맞추기",
  purpose: "카드뉴스 주제 정하기",
  invite_indexes: [0],
  first_message: "분석 결과 공유 부탁드려요",
  ...p,
});

// 5명: i 번 직원의 j 번 동료 = 자신을 뺀 목록의 j 번
const N = 5;
const colleagueIndexOf = (i: number, j: number) => {
  const others = Array.from({ length: N }, (_, k) => k).filter((k) => k !== i);
  return others[j] ?? null;
};

describe("planRooms", () => {
  it("drops rooms nobody needs and maps invite indexes to the full list", () => {
    const plans = planRooms([proposal({ need_room: false }), proposal({ invite_indexes: [0, 2] }), null, null, null], colleagueIndexOf);
    expect(plans).toHaveLength(1);
    // 1 번 직원의 동료 목록 [0,2,3,4] → 0 번 = 0, 2 번 = 3
    expect(plans[0]).toMatchObject({ creatorIndex: 1, inviteIndexes: [0, 3] });
  });

  it("removes invalid, duplicate invites and caps members", () => {
    const [plan] = planRooms([proposal({ invite_indexes: [0, 0, 9, 1.5, 1, 2, 3] }), null, null, null, null], colleagueIndexOf);
    expect(plan.inviteIndexes).toEqual([1, 2, 3].slice(0, MAX_ROOM_MEMBERS - 1));
  });

  it("skips empty titles, no invites and identical member sets", () => {
    const plans = planRooms(
      [proposal({ invite_indexes: [0] }), proposal({ invite_indexes: [0] }), proposal({ title: "  " }), proposal({ invite_indexes: [] }), null],
      colleagueIndexOf,
    );
    // 0↔1 방이 두 번 제안됨 → 하나만
    expect(plans.map((p) => p.creatorIndex)).toEqual([0]);
  });

  it(`caps rooms at ${MAX_ROOMS_PER_DAY} per day`, () => {
    const plans = planRooms(Array.from({ length: N }, (_, i) => proposal({ invite_indexes: [i % 4] })), colleagueIndexOf);
    expect(plans.length).toBeLessThanOrEqual(MAX_ROOMS_PER_DAY);
  });

  it("falls back to the title when purpose is blank", () => {
    const [plan] = planRooms([proposal({ purpose: " " }), null, null, null, null], colleagueIndexOf);
    expect(plan.purpose).toBe(plan.title);
  });
});

describe("action items", () => {
  const members = [
    { id: "a", name: "가나" },
    { id: "b", name: "다라" },
  ];

  it("keeps only valid members and non-empty tasks", () => {
    const items = toStoredActionItems({ action_items: [{ member_index: 0, task: " 초안 작성 " }, { member_index: 5, task: "x" }, { member_index: 1, task: "  " }] }, members);
    expect(items).toEqual([{ employee_id: "a", name: "가나", task: "초안 작성" }]);
  });

  it("parseActionItems ignores junk", () => {
    expect(parseActionItems(null)).toEqual([]);
    expect(parseActionItems([{ employee_id: "a", task: "t" }, { task: "no id" }, 3])).toEqual([{ employee_id: "a", name: "", task: "t" }]);
  });

  it("formatChatsForPrompt shows the conclusion and only my tasks", () => {
    const text = formatChatsForPrompt(
      [
        { title: "방1", summary: "A 로 가기로", action_items: [{ employee_id: "a", name: "가나", task: "초안" }, { employee_id: "b", name: "다라", task: "검토" }] },
        { title: "방2", summary: null, action_items: [] },
      ],
      "a",
    );
    expect(text).toContain("[방1] 결론: A 로 가기로");
    expect(text).toContain("내가 하기로 한 일: 초안");
    expect(text).not.toContain("검토");
    expect(text).not.toContain("방2");
  });
});

describe("prompts", () => {
  const members = [
    { name: "가나", title: "리서처", todayTask: "트렌드 조사" },
    { name: "다라", title: "마케터", todayTask: null },
  ];

  it("proposal prompt lists colleagues by index", () => {
    const p = roomProposalPrompt({ myTask: null, colleagues: members, todayMaterials: "" });
    expect(p).toContain("[0] 가나 — 리서처 · 오늘 업무: 트렌드 조사");
    expect(p).toContain("[1] 다라 — 마케터");
    expect(p).toContain("need_room");
  });

  it("turn prompt includes history and the last-round instruction", () => {
    const p = chatTurnPrompt({ roomTitle: "방", purpose: "정하기", myTask: null, members, lines: [{ speaker: "가나", content: "안녕하세요" }], lastRound: true });
    expect(p).toContain("가나: 안녕하세요");
    expect(p).toContain("마지막 발언");
  });

  it("conclusion prompt asks only for decided things", () => {
    const p = chatConclusionPrompt({ roomTitle: "방", purpose: "정하기", members, lines: [] });
    expect(p).toContain("(아직 대화 없음)");
    expect(p).toContain("member_index");
  });
});
