import { describe, expect, it } from "vitest";
import {
  AFFINITY_MAX,
  AFFINITY_MIN,
  MAX_TALK_MEMBERS,
  MAX_TALK_ROOMS,
  affinityDelta,
  affinityLabel,
  clampAffinity,
  formatOfficeNews,
  lunchWeight,
  orderedPair,
  pairKey,
  planTalkGroups,
  relationHint,
  roomAffinityChanges,
  roomMoodLine,
  smallTalkTurnPrompt,
} from "@/lib/agents/prompts/small-talk";
import { formatColleagues, roomProposalPrompt } from "@/lib/agents/prompts/team-chat";
import { SmallTalkTurnSchema } from "@/lib/agents/schemas";
import { DEFAULT_SCHEDULE, WORKFLOW_STAGES } from "@/lib/types/domain";
import { stageStartTime } from "@/lib/schedule";

/** 고정 시드 난수 (테스트 재현용) */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

describe("pairs and affinity", () => {
  it("pair keys ignore order and DB pairs keep a < b", () => {
    expect(pairKey("b", "a")).toBe(pairKey("a", "b"));
    expect(orderedPair("z", "a")).toEqual({ employee_a: "a", employee_b: "z" });
  });

  it("clamps affinity to the allowed range", () => {
    expect(clampAffinity(99)).toBe(AFFINITY_MAX);
    expect(clampAffinity(-99)).toBe(AFFINITY_MIN);
    expect(clampAffinity(2.4)).toBe(2);
  });

  it("labels relationships by affinity", () => {
    expect(affinityLabel(8).label).toBe("단짝");
    expect(affinityLabel(3).label).toBe("친한 사이");
    expect(affinityLabel(0).label).toBe("그냥 동료");
    expect(affinityLabel(-4).label).toBe("서먹한 사이");
    expect(affinityLabel(-9).label).toBe("불편한 사이");
  });

  it("still lets people who dislike each other have lunch sometimes", () => {
    expect(lunchWeight(AFFINITY_MIN)).toBeGreaterThan(0);
    expect(lunchWeight(AFFINITY_MAX)).toBeGreaterThan(lunchWeight(0));
  });

  it("turns both people's last vibe into a -2..2 change", () => {
    expect(affinityDelta("good", "good")).toBe(2);
    expect(affinityDelta("good", "awkward")).toBe(0);
    expect(affinityDelta("awkward", undefined)).toBe(-1);
  });

  it("counts every pair in a room", () => {
    const changes = roomAffinityChanges(["a", "b", "c"], new Map([["a", "good"], ["b", "good"], ["c", "awkward"]]));
    expect(changes).toEqual([
      { a: "a", b: "b", delta: 2 },
      { a: "a", b: "c", delta: 0 },
      { a: "b", b: "c", delta: 0 },
    ]);
  });

  it("summarises the room mood", () => {
    expect(roomMoodLine(["good", "good"])).toContain("화기애애");
    expect(roomMoodLine(["awkward", "awkward"])).toContain("어색");
    expect(roomMoodLine(["good", "awkward"])).toContain("무난");
  });
});

describe("planTalkGroups", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];

  it("makes at most MAX_TALK_ROOMS groups of 2~3 distinct people", () => {
    for (let seed = 1; seed < 50; seed++) {
      const groups = planTalkGroups(ids, () => 0, seeded(seed));
      expect(groups.length).toBeLessThanOrEqual(MAX_TALK_ROOMS);
      const all = groups.flat();
      expect(new Set(all).size).toBe(all.length);
      for (const g of groups) {
        expect(g.length).toBeGreaterThanOrEqual(2);
        expect(g.length).toBeLessThanOrEqual(MAX_TALK_MEMBERS);
      }
    }
  });

  it("needs at least two people", () => {
    expect(planTalkGroups(["a"], () => 0)).toEqual([]);
    expect(planTalkGroups(["a", "a"], () => 0)).toEqual([]);
  });

  it("pairs close friends more often than strangers", () => {
    const friends = (x: string, y: string) => (pairKey(x, y) === pairKey("a", "b") ? AFFINITY_MAX : AFFINITY_MIN);
    const rand = seeded(7);
    let together = 0;
    for (let i = 0; i < 300; i++) {
      if (planTalkGroups(["a", "b", "c", "d"], friends, rand).some((g) => g.includes("a") && g.includes("b"))) together++;
    }
    // 무작위라면 a·b 가 같은 방일 확률은 1/3 정도
    expect(together / 300).toBeGreaterThan(0.5);
  });
});

describe("small talk prompts", () => {
  it("puts personality, relations and real news into the prompt", () => {
    const prompt = smallTalkTurnPrompt({
      personality: "수다스럽고 먹는 걸 좋아한다",
      members: [
        { name: "민지", title: "리서처", relation: null },
        { name: "준호", title: "마케터", relation: "친한 사이 😊" },
      ],
      news: [{ kind: "overtime", name: "준호" }],
      lines: [],
      opening: true,
      lastRound: false,
    });
    expect(prompt).toContain("수다스럽고");
    expect(prompt).toContain("준호 (마케터) · 나와의 사이: 친한 사이");
    expect(prompt).toContain("준호 님이 최근 야근했다");
    expect(prompt).toContain("지어내지 않는다");
  });

  it("says when there is no news", () => {
    expect(formatOfficeNews([])).toContain("없음");
  });

  it("validates the turn schema", () => {
    expect(SmallTalkTurnSchema.parse({ message: "점심 뭐 드실래요?", vibe: "good" }).vibe).toBe("good");
    expect(() => SmallTalkTurnSchema.parse({ message: "x", vibe: "angry" })).toThrow();
  });
});

describe("work chat uses affinity", () => {
  it("shows the relation only when it is not neutral", () => {
    expect(relationHint(undefined)).toBeNull();
    expect(relationHint(0)).toBeNull();
    expect(relationHint(7)).toContain("단짝");
    expect(formatColleagues([{ name: "준호", title: "마케터", todayTask: null, relation: "단짝 💛" }])).toContain("나와의 사이: 단짝");
    expect(roomProposalPrompt({ myTask: null, colleagues: [], todayMaterials: "" })).toContain("친한 동료");
  });
});

describe("workday stage", () => {
  it("runs small talk right after the work chat, at lunch", () => {
    expect(WORKFLOW_STAGES.indexOf("small_talk")).toBe(WORKFLOW_STAGES.indexOf("team_chat") + 1);
    expect(stageStartTime("small_talk", DEFAULT_SCHEDULE)).toBe(DEFAULT_SCHEDULE.lunch);
    expect(DEFAULT_SCHEDULE.team_review < DEFAULT_SCHEDULE.lunch && DEFAULT_SCHEDULE.lunch < DEFAULT_SCHEDULE.content).toBe(true);
  });
});
