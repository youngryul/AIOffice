import { describe, expect, it } from "vitest";
import { zodTextFormat } from "openai/helpers/zod";
import { DesignOutputSchema, TechReviewOutputSchema, type DesignOutput, type TechReviewOutput } from "@/lib/agents/schemas";
import { parseDesignGuide, parseTechReview, toStoredDesignGuide, toStoredTechReview } from "@/lib/agents/build-design";
import { ROLE_CATALOG } from "@/lib/agents/roles";
import { ROLE_PROMPTS } from "@/lib/agents/prompts/roles";
import { DEPARTMENTS, ROLES, WORKFLOW_STAGES } from "@/lib/types/domain";
import { taskTypeForRole } from "@/lib/agents/workflow/helpers";

type JsonSchema = {
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
};

function assertStrict(schema: JsonSchema, path = "$"): void {
  if (schema.properties) {
    expect(schema.additionalProperties, `${path}.additionalProperties`).toBe(false);
    expect(new Set(schema.required ?? []), `${path}.required`).toEqual(new Set(Object.keys(schema.properties)));
    for (const [k, v] of Object.entries(schema.properties)) assertStrict(v, `${path}.${k}`);
  }
  if (schema.items) assertStrict(schema.items, `${path}[]`);
}

describe("개발 · 디자인 Structured Output", () => {
  it.each([
    ["tech_review", TechReviewOutputSchema],
    ["design_guide", DesignOutputSchema],
  ] as const)("%s converts to a strict OpenAI JSON schema", (name, schema) => {
    const format = zodTextFormat(schema, name);
    expect(format.strict).toBe(true);
    assertStrict(format.schema as JsonSchema);
  });
});

const by = { id: "e1", name: "오준서" };
const at = new Date("2026-12-01T05:00:00Z");

describe("기술 검토 저장/파싱", () => {
  const raw: TechReviewOutput["reviews"][number] = {
    opportunity_index: 0,
    verdict: "build_now",
    verdict_reason: "  기존 API 로 충분히 가능  ",
    feasibility_score: 140,
    recommended_stack: ["Next.js — 익숙함", "", "Supabase — 인증 포함"],
    mvp_features: ["a", "b", "c"],
    build_steps: ["1", "2", "3"],
    estimated_days: 0,
    technical_risks: ["rate limit"],
    reusable_tools: ["OpenAI API"],
    first_prototype: "검색어 → 요약 카드 3장",
  };

  it("점수 · 기간을 범위 안으로 보정하고 빈 항목을 버린다", () => {
    const stored = toStoredTechReview(raw, by, at);
    expect(stored.feasibility_score).toBe(100);
    expect(stored.estimated_days).toBe(1);
    expect(stored.recommended_stack).toEqual(["Next.js — 익숙함", "Supabase — 인증 포함"]);
    expect(stored.verdict_reason).toBe("기존 API 로 충분히 가능");
    expect(stored.reviewer).toEqual(by);
  });

  it("저장된 값을 다시 읽을 수 있고, 형식이 다르면 null", () => {
    const stored = toStoredTechReview(raw, by, at);
    expect(parseTechReview(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(parseTechReview(null)).toBeNull();
    expect(parseTechReview({ foo: 1 })).toBeNull();
    expect(parseTechReview({ verdict: "maybe" })?.verdict).toBe("validate_first");
  });
});

describe("디자인 가이드 저장/파싱", () => {
  const raw: DesignOutput["guides"][number] = {
    idea_index: 0,
    concept: "밤의 개발자 책상",
    mood_keywords: ["차분함", "집중"],
    color_palette: [
      { hex: "#1E293B", usage: "배경" },
      { hex: "blue", usage: "강조" },
      { hex: "#FACC15", usage: "강조" },
    ],
    typography: "굵은 고딕 제목",
    layout: [{ section: "슬라이드 1", visual: "노트북 일러스트", text: "AI 가 코드를 짠다" }],
    thumbnail_text: "코딩, 이제 말로",
    image_prompts: ["isometric desk at night"],
    avoid: ["작은 글씨"],
  };

  it("형식이 틀린 색은 버리고 HEX 는 소문자로 저장한다", () => {
    const stored = toStoredDesignGuide(raw, by, at);
    expect(stored.color_palette).toEqual([
      { hex: "#1e293b", usage: "배경" },
      { hex: "#facc15", usage: "강조" },
    ]);
    expect(parseDesignGuide(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(parseDesignGuide([])).toBeNull();
  });
});

describe("역할 카탈로그", () => {
  it("모든 역할이 카탈로그 · 프롬프트 · 업무 종류 · 부서를 가진다", () => {
    for (const role of ROLES) {
      expect(ROLE_CATALOG[role]?.key).toBe(role);
      expect(ROLE_PROMPTS[role]?.trim().length).toBeGreaterThan(0);
      expect(taskTypeForRole(role)).toBeTruthy();
      expect(DEPARTMENTS).toContain(ROLE_CATALOG[role].department);
    }
  });

  it("아바타 이모지가 역할마다 달라야 한다 (이모지 → 역할 역매핑)", () => {
    const avatars = ROLES.map((r) => ROLE_CATALOG[r].avatar);
    expect(new Set(avatars).size).toBe(avatars.length);
  });

  it("개발 · 디자인 단계는 콘텐츠 기획 다음, 임원 회의 전", () => {
    expect(WORKFLOW_STAGES.indexOf("build_design")).toBe(WORKFLOW_STAGES.indexOf("content") + 1);
    expect(WORKFLOW_STAGES.indexOf("executive_meeting")).toBe(WORKFLOW_STAGES.indexOf("build_design") + 1);
  });
});
