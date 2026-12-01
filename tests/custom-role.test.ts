import { describe, expect, it } from "vitest";
import { zodTextFormat } from "openai/helpers/zod";
import { CustomWorkOutputSchema } from "@/lib/agents/schemas";
import {
  CUSTOM_ROLE_DEPARTMENTS,
  CUSTOM_ROLE_EMOJIS,
  CUSTOM_ROLE_EXAMPLES,
  customRolePrompt,
  customRoleSummary,
  parseCustomRole,
  parseCustomRoleForm,
  parseCustomWork,
  roleTitleOf,
  splitDuties,
} from "@/lib/agents/custom-role";
import { customWorkPrompt } from "@/lib/agents/prompts/custom";
import { resolveEmployeeTools } from "@/lib/tools";
import { ROLE_CATALOG } from "@/lib/agents/roles";
import { taskTypeForRole } from "@/lib/agents/workflow/helpers";

type JsonSchema = { properties?: Record<string, JsonSchema>; required?: string[]; additionalProperties?: boolean; items?: JsonSchema };

function assertStrict(schema: JsonSchema, path = "$"): void {
  if (schema.properties) {
    expect(schema.additionalProperties, `${path}.additionalProperties`).toBe(false);
    expect(new Set(schema.required ?? []), `${path}.required`).toEqual(new Set(Object.keys(schema.properties)));
    for (const [k, v] of Object.entries(schema.properties)) assertStrict(v, `${path}.${k}`);
  }
  if (schema.items) assertStrict(schema.items, `${path}[]`);
}

const marketer = {
  title: "마케터",
  description: "콘텐츠를 더 많은 사람에게 알린다",
  duties: ["홍보 문구 작성", "채널 추천"],
  deliverable: "홍보 문구 3안",
  web_search: false,
};

function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

describe("splitDuties", () => {
  it("splits on newlines and commas, strips bullets, drops blanks", () => {
    expect(splitDuties("- 홍보 문구 작성\n• 채널 추천,  반응 분석 \n\n")).toEqual(["홍보 문구 작성", "채널 추천", "반응 분석"]);
  });
  it("keeps at most 8 duties of at most 80 chars", () => {
    const out = splitDuties(Array.from({ length: 12 }, (_, i) => `업무${i}${"가".repeat(100)}`).join("\n"));
    expect(out).toHaveLength(8);
    expect(out.every((d) => d.length <= 80)).toBe(true);
  });
});

describe("parseCustomRoleForm", () => {
  it("parses a complete form", () => {
    const r = parseCustomRoleForm(
      form({ custom_title: " 마케터 ", custom_description: "알린다", custom_duties: "a, b", custom_deliverable: "문구 3안", custom_web_search: "on" }),
    );
    expect(r).toEqual({ ok: true, def: { title: "마케터", description: "알린다", duties: ["a", "b"], deliverable: "문구 3안", web_search: true } });
  });
  it("rejects a missing title or deliverable with a Korean message", () => {
    const noTitle = parseCustomRoleForm(form({ custom_description: "x", custom_deliverable: "y" }));
    expect(noTitle).toEqual({ ok: false, error: "직무명을 입력하세요." });
    const noDeliverable = parseCustomRoleForm(form({ custom_title: "x", custom_description: "y" }));
    expect(noDeliverable.ok).toBe(false);
  });
  it("treats an unchecked web-search box as false", () => {
    const r = parseCustomRoleForm(form({ custom_title: "x", custom_description: "y", custom_deliverable: "z" }));
    expect(r.ok && r.def.web_search).toBe(false);
  });
});

describe("parseCustomRole (DB jsonb)", () => {
  it("round-trips a stored definition", () => {
    expect(parseCustomRole(JSON.parse(JSON.stringify(marketer)))).toEqual(marketer);
  });
  it.each([null, undefined, "마케터", [], {}, { title: "" }, { title: 3 }])("returns null for %j", (v) => {
    expect(parseCustomRole(v)).toBeNull();
  });
  it("drops non-string duties and coerces web_search strictly", () => {
    expect(parseCustomRole({ ...marketer, duties: ["a", 1, null, "b"], web_search: "true" })).toMatchObject({ duties: ["a", "b"], web_search: false });
  });
});

describe("roleTitleOf", () => {
  it("uses the CEO-defined title for custom roles", () => {
    expect(roleTitleOf({ role: "custom", custom_role: marketer })).toBe("마케터");
  });
  it("falls back to the catalog title", () => {
    expect(roleTitleOf({ role: "custom", custom_role: null })).toBe("직접 만든 직무");
    expect(roleTitleOf({ role: "developer" })).toBe(ROLE_CATALOG.developer.title);
  });
});

describe("prompts", () => {
  it("summary and role prompt include the definition", () => {
    expect(customRoleSummary(marketer)).toContain("홍보 문구 작성, 채널 추천");
    const p = customRolePrompt(marketer);
    expect(p).toContain('"마케터"');
    expect(p).toContain("- 채널 추천");
    expect(p).toContain("홍보 문구 3안");
  });
  it("work prompt marks empty materials and includes the task", () => {
    const p = customWorkPrompt(marketer, { task: { title: "마케터 정기 업무", description: null }, opportunities: [], contents: [], trends: [] });
    expect(p).toContain("마케터 정기 업무");
    expect(p).toContain("(없음)");
  });
});

describe("custom role wiring", () => {
  it("maps to the custom task type", () => {
    expect(taskTypeForRole("custom")).toBe("custom");
  });
  it("adds web search only when the CEO turned it on", () => {
    expect(resolveEmployeeTools({ role: "custom", custom_role: { ...marketer, web_search: true }, position: "associate" })).toContain("webSearch");
    expect(resolveEmployeeTools({ role: "custom", custom_role: marketer, position: "associate" })).not.toContain("webSearch");
    // 기본 역할은 직무 정의가 있어도 영향을 받지 않는다
    expect(resolveEmployeeTools({ role: "designer", custom_role: { ...marketer, web_search: true }, position: "associate" })).not.toContain("webSearch");
  });
  it("examples are valid templates", () => {
    for (const ex of CUSTOM_ROLE_EXAMPLES) {
      expect(parseCustomRole(ex)?.title).toBe(ex.title);
      expect(CUSTOM_ROLE_DEPARTMENTS).toContain(ex.department);
      expect(CUSTOM_ROLE_EMOJIS).toContain(ex.avatar);
    }
    expect(CUSTOM_ROLE_DEPARTMENTS).not.toContain("executive");
  });
});

describe("custom work output", () => {
  it("converts to a strict OpenAI JSON schema", () => {
    assertStrict(zodTextFormat(CustomWorkOutputSchema, "custom_work").schema as JsonSchema);
  });
  it("parseCustomWork reads stored output and rejects junk", () => {
    const out = parseCustomWork({ summary: "s", deliverable_title: "", deliverable: "본문", key_points: ["a", 2], next_actions: [], ceo_needs: "", confidence: 70 });
    expect(out).toEqual({ summary: "s", deliverable_title: "오늘의 결과물", deliverable: "본문", key_points: ["a"], next_actions: [], ceo_needs: "" });
    expect(parseCustomWork({ summary: "s" })).toBeNull();
    expect(parseCustomWork(null)).toBeNull();
  });
});
