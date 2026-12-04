/**
 * Instagram 게시물 조립 (순수 함수 — 서버 · 클라이언트 · 테스트에서 사용).
 * 콘텐츠 기획 원고(body) + 디자이너 가이드 → 슬라이드 이미지 사양 · 캡션.
 */
import type { StoredDesignGuide } from "@/lib/agents/build-design";

/** Instagram 제한 (Content Publishing API) */
export const IG_LIMITS = {
  captionChars: 2200,
  hashtags: 30,
  carouselMax: 10,
  /** 4:5 세로형 — 피드에서 가장 크게 보이는 비율 */
  width: 1080,
  height: 1350,
} as const;

export interface InstagramContentBody {
  carousel_title?: string | null;
  slides?: string[];
  caption?: string | null;
  cta?: string | null;
  hashtags?: string[];
  image_prompt?: string | null;
}

type GuideForSlides = Pick<StoredDesignGuide, "color_palette" | "thumbnail_text" | "layout" | "image_prompts" | "mood_keywords" | "avoid">;

export interface SlideTheme {
  background: string;
  text: string;
  accent: string;
}

export interface SlideSpec {
  index: number;
  total: number;
  kind: "cover" | "body";
  /** 표지에만: 캐러셀 제목 (작은 머리글) */
  eyebrow: string | null;
  /** 이미지 위에 얹는 짧은 문구 (이미지가 주인공, 글은 보조) */
  text: string;
  theme: SlideTheme;
  handle: string | null;
  /** 배경 이미지 생성 프롬프트 (영어 · 글자 없는 장면) */
  imagePrompt: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_THEME: SlideTheme = { background: "#111827", text: "#f9fafb", accent: "#f472b6" };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** 디자이너 팔레트의 '용도' 설명으로 배경 · 글자 · 강조색을 고른다. 글자가 안 읽히면 흑/백으로 보정. */
export function themeFromGuide(guide: Pick<StoredDesignGuide, "color_palette"> | null): SlideTheme {
  const palette = (guide?.color_palette ?? []).filter((c) => HEX.test(c.hex));
  if (!palette.length) return DEFAULT_THEME;
  const find = (re: RegExp) => palette.find((c) => re.test(c.usage))?.hex;
  const background = find(/배경|background|bg/i) ?? palette[0].hex;
  const rest = palette.filter((c) => c.hex !== background);
  let text = find(/글자|글씨|텍스트|본문|제목|text|font/i) ?? rest[0]?.hex ?? DEFAULT_THEME.text;
  let accent = find(/강조|포인트|accent|highlight|cta/i) ?? rest.find((c) => c.hex !== text)?.hex ?? DEFAULT_THEME.accent;
  if (text === background || contrastRatio(text, background) < 4.5) {
    text = luminance(background) > 0.4 ? "#111111" : "#ffffff";
  }
  if (accent === background || contrastRatio(accent, background) < 2) accent = text;
  return { background, text, accent };
}

const SLIDE_PREFIX = /^(slide|슬라이드)\s*\d+\s*[:.)\-–]\s*/i;

/** 디자이너 레이아웃에서 i 번째 슬라이드 항목 찾기 ('슬라이드 3' 처럼 번호가 있으면 번호 우선) */
function layoutFor(guide: GuideForSlides | null, i: number) {
  const layout = guide?.layout ?? [];
  return layout.find((l) => new RegExp(`(slide|슬라이드)\\s*${i + 1}(?!\\d)`, "i").test(l.section)) ?? layout[i] ?? null;
}

/**
 * 배경 이미지 프롬프트. 모든 슬라이드가 같은 스타일 문장으로 시작해 캐러셀이 한 세트처럼 보이게 하고,
 * 장면 설명은 디자이너의 슬라이드별 visual(없으면 슬라이드 문구)로 바꾼다. 글자는 넣지 않는다 (한글이 깨지므로 문구는 따로 얹는다).
 */
export function buildImagePrompt(guide: GuideForSlides | null, body: InstagramContentBody, i: number, slideText: string, theme: SlideTheme): string {
  const style = guide?.image_prompts?.[0]?.trim() || body.image_prompt?.trim() || "Clean modern editorial photography, soft natural light";
  const scene = layoutFor(guide, i)?.visual?.trim() || `A visual metaphor for: ${slideText}`;
  const mood = guide?.mood_keywords?.length ? `Mood: ${guide.mood_keywords.join(", ")}.` : "";
  const avoid = guide?.avoid?.length ? `Avoid: ${guide.avoid.join("; ")}.` : "";
  return [
    `Style: ${style}.`,
    `Scene: ${scene}.`,
    mood,
    `Color palette leaning on ${theme.background}, ${theme.accent} and ${theme.text}.`,
    "Vertical 4:5 Instagram carousel image, the image itself must tell the story. Keep the bottom third calmer so a short caption can sit on top.",
    "Absolutely no text, letters, words, numbers, logos, UI or watermarks in the image.",
    avoid,
  ]
    .filter(Boolean)
    .join(" ");
}

/** 원고의 슬라이드 문구 → 이미지 사양. 슬라이드가 없으면 제목/훅으로 한 장. */
export function buildSlideSpecs(
  idea: { title: string; hook: string | null; body: InstagramContentBody },
  guide: GuideForSlides | null,
  handle: string | null,
): SlideSpec[] {
  const theme = themeFromGuide(guide);
  const texts = (idea.body.slides ?? []).map((s) => s.trim().replace(SLIDE_PREFIX, "")).filter(Boolean).slice(0, IG_LIMITS.carouselMax);
  if (!texts.length) texts.push(guide?.thumbnail_text?.trim() || idea.hook?.trim() || idea.title);
  const eyebrow = idea.body.carousel_title?.trim() || null;
  return texts.map((full, i) => {
    // 이미지 위 문구는 짧게: 표지는 디자이너 썸네일 문구, 나머지는 디자이너가 줄인 화면 문구가 더 짧으면 그것을 쓴다
    const designed = (i === 0 ? guide?.thumbnail_text?.trim() : "") || layoutFor(guide, i)?.text?.trim().replace(SLIDE_PREFIX, "") || "";
    const text = designed && designed.length < full.length ? designed : full;
    return {
      index: i,
      total: texts.length,
      kind: i === 0 ? "cover" : "body",
      eyebrow: i === 0 && eyebrow && eyebrow !== text ? eyebrow : null,
      text,
      theme,
      handle,
      imagePrompt: buildImagePrompt(guide, idea.body, i, full, theme),
    };
  });
}

/** '#태그' 형태로 정규화 · 중복 제거 · 최대 30개 */
export function normalizeHashtags(tags: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags ?? []) {
    for (const part of raw.split(/\s+/)) {
      const tag = part.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
      if (!tag || seen.has(tag.toLowerCase())) continue;
      seen.add(tag.toLowerCase());
      out.push(`#${tag}`);
      if (out.length >= IG_LIMITS.hashtags) return out;
    }
  }
  return out;
}

/** 캡션 본문 + CTA + 해시태그. 2,200자를 넘으면 본문을 줄인다 (해시태그는 지킨다). */
export function buildCaption(body: InstagramContentBody): string {
  const tags = normalizeHashtags(body.hashtags).join(" ");
  const cta = body.cta?.trim() ?? "";
  let main = body.caption?.trim() ?? "";
  const tail = [cta, tags].filter(Boolean).join("\n\n");
  const budget = IG_LIMITS.captionChars - (tail ? tail.length + 2 : 0);
  if (main.length > budget) main = `${main.slice(0, Math.max(0, budget - 1)).trimEnd()}…`;
  return [main, tail].filter(Boolean).join("\n\n");
}

/** 게시 직전 검증 — 문제가 있으면 사람이 읽을 메시지 목록 */
export function validateCaption(caption: string): string[] {
  const problems: string[] = [];
  if (caption.length > IG_LIMITS.captionChars) problems.push(`캡션이 ${caption.length}자입니다 (최대 ${IG_LIMITS.captionChars}자).`);
  const tagCount = caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (tagCount > IG_LIMITS.hashtags) problems.push(`해시태그가 ${tagCount}개입니다 (최대 ${IG_LIMITS.hashtags}개).`);
  return problems;
}

/** Instagram 서버가 내려받을 수 없는 주소(로컬 개발 환경)인지 */
export function isPrivateUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "::1" ||
      host === "[::1]" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === "host.docker.internal"
    );
  } catch {
    return true;
  }
}
