/**
 * 개발자 기술 검토(aio_opportunities.tech_review) · 디자이너 디자인 가이드(aio_content_ideas.design_guide)
 * 저장 형태와 파서 (순수 함수 — 서버/클라이언트 양쪽에서 사용).
 */
import type { DesignOutput, TechReviewOutput } from "./schemas";
import { TECH_VERDICTS } from "./schemas";

type TechReviewItem = Omit<TechReviewOutput["reviews"][number], "opportunity_index">;
type DesignGuideItem = Omit<DesignOutput["guides"][number], "idea_index">;

interface Reviewer {
  id: string;
  name: string;
}

export interface StoredTechReview extends TechReviewItem {
  reviewer: Reviewer | null;
  reviewed_at: string;
}

export interface StoredDesignGuide extends DesignGuideItem {
  designer: Reviewer | null;
  designed_at: string;
}

export const TECH_VERDICT_META: Record<StoredTechReview["verdict"], { label: string; emoji: string; variant: "success" | "warning" | "secondary" }> = {
  build_now: { label: "바로 만들 수 있어요", emoji: "🚀", variant: "success" },
  validate_first: { label: "먼저 검증이 필요해요", emoji: "🧪", variant: "warning" },
  not_recommended: { label: "지금은 비추천", emoji: "✋", variant: "secondary" },
};

const HEX = /^#[0-9a-f]{6}$/i;

const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const num = (v: unknown, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min;
};

const reviewer = (v: unknown): Reviewer | null =>
  v && typeof v === "object" && "id" in v && "name" in v ? { id: String(v.id), name: String(v.name) } : null;

/** AI 출력 1건 → 저장용 (길이 · 범위 보정) */
export function toStoredTechReview(r: TechReviewOutput["reviews"][number], by: Reviewer, at: Date): StoredTechReview {
  return {
    verdict: TECH_VERDICTS.includes(r.verdict) ? r.verdict : "validate_first",
    verdict_reason: str(r.verdict_reason, 400),
    feasibility_score: num(r.feasibility_score, 0, 100),
    recommended_stack: strings(r.recommended_stack, 6),
    mvp_features: strings(r.mvp_features, 6),
    build_steps: strings(r.build_steps, 7),
    estimated_days: num(r.estimated_days, 1, 365),
    technical_risks: strings(r.technical_risks, 5),
    reusable_tools: strings(r.reusable_tools, 8),
    first_prototype: str(r.first_prototype, 300),
    reviewer: by,
    reviewed_at: at.toISOString(),
  };
}

export function toStoredDesignGuide(g: DesignOutput["guides"][number], by: Reviewer, at: Date): StoredDesignGuide {
  return {
    concept: str(g.concept, 200),
    mood_keywords: strings(g.mood_keywords, 6),
    // 형식이 틀린 색은 버린다 (화면에 색 견본으로 그리기 때문)
    color_palette: (Array.isArray(g.color_palette) ? g.color_palette : [])
      .filter((c) => c && HEX.test(String(c.hex).trim()))
      .slice(0, 6)
      .map((c) => ({ hex: String(c.hex).trim().toLowerCase(), usage: str(c.usage, 60) })),
    typography: str(g.typography, 300),
    layout: (Array.isArray(g.layout) ? g.layout : []).slice(0, 12).map((l) => ({ section: str(l.section, 60), visual: str(l.visual, 400), text: str(l.text, 300) })),
    thumbnail_text: str(g.thumbnail_text, 60),
    image_prompts: strings(g.image_prompts, 3),
    avoid: strings(g.avoid, 4),
    designer: by,
    designed_at: at.toISOString(),
  };
}

/** DB jsonb → 화면용 (마이그레이션 전이거나 형식이 다르면 null) */
export function parseTechReview(json: unknown): StoredTechReview | null {
  if (!json || typeof json !== "object" || !("verdict" in json)) return null;
  const j = json as Record<string, unknown>;
  return {
    verdict: TECH_VERDICTS.includes(j.verdict as never) ? (j.verdict as StoredTechReview["verdict"]) : "validate_first",
    verdict_reason: str(j.verdict_reason),
    feasibility_score: num(j.feasibility_score, 0, 100),
    recommended_stack: strings(j.recommended_stack, 10),
    mvp_features: strings(j.mvp_features, 10),
    build_steps: strings(j.build_steps, 10),
    estimated_days: num(j.estimated_days, 1, 365),
    technical_risks: strings(j.technical_risks, 10),
    reusable_tools: strings(j.reusable_tools, 10),
    first_prototype: str(j.first_prototype),
    reviewer: reviewer(j.reviewer),
    reviewed_at: str(j.reviewed_at),
  };
}

export function parseDesignGuide(json: unknown): StoredDesignGuide | null {
  if (!json || typeof json !== "object" || !("concept" in json)) return null;
  const j = json as Record<string, unknown>;
  const palette = Array.isArray(j.color_palette) ? (j.color_palette as { hex?: unknown; usage?: unknown }[]) : [];
  const layout = Array.isArray(j.layout) ? (j.layout as { section?: unknown; visual?: unknown; text?: unknown }[]) : [];
  return {
    concept: str(j.concept),
    mood_keywords: strings(j.mood_keywords, 10),
    color_palette: palette.filter((c) => HEX.test(str(c?.hex))).map((c) => ({ hex: str(c.hex), usage: str(c.usage) })),
    typography: str(j.typography),
    layout: layout.map((l) => ({ section: str(l?.section), visual: str(l?.visual), text: str(l?.text) })),
    thumbnail_text: str(j.thumbnail_text),
    image_prompts: strings(j.image_prompts, 5),
    avoid: strings(j.avoid, 5),
    designer: reviewer(j.designer),
    designed_at: str(j.designed_at),
  };
}
