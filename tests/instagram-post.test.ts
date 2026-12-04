import { describe, expect, it } from "vitest";
import { buildCaption, buildSlideSpecs, contrastRatio, IG_LIMITS, isPrivateUrl, normalizeHashtags, themeFromGuide, validateCaption } from "@/lib/instagram/post";

const emptyGuide = { color_palette: [], thumbnail_text: "", layout: [], image_prompts: [], mood_keywords: [], avoid: [] };

describe("normalizeHashtags", () => {
  it("'#' 를 붙이고 공백으로 묶인 태그를 나누며 대소문자 무시 중복 제거", () => {
    expect(normalizeHashtags(["AI", "#바이브코딩", "#ai", "생산성 #툴"])).toEqual(["#AI", "#바이브코딩", "#생산성", "#툴"]);
  });
  it("특수문자를 지우고 30개로 자른다", () => {
    const many = Array.from({ length: 40 }, (_, i) => `tag${i}!`);
    const out = normalizeHashtags(many);
    expect(out).toHaveLength(IG_LIMITS.hashtags);
    expect(out[0]).toBe("#tag0");
  });
});

describe("buildCaption", () => {
  it("본문 · CTA · 해시태그를 빈 줄로 잇는다", () => {
    expect(buildCaption({ caption: "본문", cta: "저장해 두세요", hashtags: ["ai", "툴"] })).toBe("본문\n\n저장해 두세요\n\n#ai #툴");
  });
  it("2,200자를 넘으면 본문만 줄이고 해시태그는 지킨다", () => {
    const caption = buildCaption({ caption: "가".repeat(3000), hashtags: ["끝"] });
    expect(caption.length).toBeLessThanOrEqual(IG_LIMITS.captionChars);
    expect(caption.endsWith("#끝")).toBe(true);
    expect(validateCaption(caption)).toEqual([]);
  });
});

describe("validateCaption", () => {
  it("해시태그 30개 초과를 잡는다", () => {
    const text = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(validateCaption(text)[0]).toContain("31개");
  });
});

describe("themeFromGuide", () => {
  it("용도 설명으로 배경 · 글자 · 강조색을 고른다", () => {
    const theme = themeFromGuide({
      color_palette: [
        { hex: "#ff3366", usage: "강조 포인트" },
        { hex: "#0b1020", usage: "배경" },
        { hex: "#f5f5f5", usage: "본문 글자" },
      ],
    });
    expect(theme).toEqual({ background: "#0b1020", text: "#f5f5f5", accent: "#ff3366" });
  });
  it("글자색 대비가 낮으면 흑/백으로 보정한다", () => {
    const theme = themeFromGuide({ color_palette: [{ hex: "#fafafa", usage: "배경" }, { hex: "#eeeeee", usage: "글자" }] });
    expect(theme.text).toBe("#111111");
    expect(contrastRatio(theme.text, theme.background)).toBeGreaterThan(4.5);
  });
  it("가이드가 없으면 기본 테마", () => {
    expect(themeFromGuide(null).background).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("buildSlideSpecs", () => {
  it("슬라이드 원고를 순서대로 · 첫 장은 표지 · 'Slide 1:' 접두어 제거", () => {
    const specs = buildSlideSpecs({ title: "제목", hook: "훅", body: { carousel_title: "캐러셀", slides: ["Slide 1: 첫 장", "둘째", " "] } }, null, "aioffice");
    expect(specs.map((s) => [s.kind, s.text, s.total])).toEqual([
      ["cover", "첫 장", 2],
      ["body", "둘째", 2],
    ]);
    expect(specs[0].eyebrow).toBe("캐러셀");
    expect(specs[1].eyebrow).toBeNull();
    expect(specs[0].handle).toBe("aioffice");
  });
  it("슬라이드가 없으면 썸네일 문구 → 훅 → 제목 순으로 한 장", () => {
    expect(buildSlideSpecs({ title: "제목", hook: "훅", body: {} }, { ...emptyGuide, thumbnail_text: "썸네일" }, null)[0].text).toBe("썸네일");
    expect(buildSlideSpecs({ title: "제목", hook: null, body: {} }, null, null)[0].text).toBe("제목");
  });
  it("이미지 위 문구는 디자이너가 줄인 문구가 더 짧으면 그것을 쓴다", () => {
    const guide = {
      ...emptyGuide,
      thumbnail_text: "AI 툴 5가지",
      layout: [
        { section: "슬라이드 2", visual: "a laptop on a desk at sunset", text: "회의록은 AI 가" },
        { section: "슬라이드 1", visual: "a person leaving office early", text: "" },
      ],
    };
    const specs = buildSlideSpecs({ title: "t", hook: null, body: { slides: ["퇴근을 앞당긴 AI 툴 5가지를 소개합니다", "회의록은 이제 AI 가 씁니다. 녹음만 켜 두세요."] } }, guide, null);
    expect(specs.map((s) => s.text)).toEqual(["AI 툴 5가지", "회의록은 AI 가"]);
    // 장면 설명은 '슬라이드 N' 번호로 찾는다 (순서가 섞여 있어도)
    expect(specs[0].imagePrompt).toContain("a person leaving office early");
    expect(specs[1].imagePrompt).toContain("a laptop on a desk at sunset");
  });
});

describe("buildImagePrompt", () => {
  it("모든 장이 같은 스타일로 시작하고 글자 금지 문구를 넣는다", () => {
    const guide = { ...emptyGuide, image_prompts: ["Warm film photography"], mood_keywords: ["calm", "hopeful"] };
    const specs = buildSlideSpecs({ title: "t", hook: null, body: { slides: ["하나", "둘"] } }, guide, null);
    for (const s of specs) {
      expect(s.imagePrompt.startsWith("Style: Warm film photography.")).toBe(true);
      expect(s.imagePrompt).toContain("no text");
      expect(s.imagePrompt).toContain("calm, hopeful");
    }
    expect(specs[1].imagePrompt).toContain("A visual metaphor for: 둘");
  });
  it("디자이너 가이드가 없으면 기획자의 image_prompt 를 스타일로 쓴다", () => {
    const [s] = buildSlideSpecs({ title: "t", hook: null, body: { slides: ["하나"], image_prompt: "Isometric 3D illustration" } }, null, null);
    expect(s.imagePrompt).toContain("Style: Isometric 3D illustration.");
  });
});

describe("isPrivateUrl", () => {
  it("로컬 · 사설 주소는 Instagram 이 받을 수 없다", () => {
    expect(isPrivateUrl("http://127.0.0.1:54321/storage/v1/object/public/a.jpg")).toBe(true);
    expect(isPrivateUrl("http://localhost:54321/x.jpg")).toBe(true);
    expect(isPrivateUrl("http://192.168.0.3/x.jpg")).toBe(true);
    expect(isPrivateUrl("https://abc.supabase.co/storage/v1/object/public/aio-instagram/x.jpg")).toBe(false);
  });
});

describe("buildCharacterPrompt", () => {
  it("슬라이드 문구 · 주제를 넣고, 정체성 유지 · 흰 배경 · 글자 금지를 요구한다", () => {
    const specs = buildSlideSpecs({ title: "제목", hook: null, body: { carousel_title: "AI 툴 5가지", slides: ["표지 문구", "중간 문구", "마지막 문구"] } }, null, null);
    for (const s of specs) {
      expect(s.characterPrompt).toContain("AI 툴 5가지");
      expect(s.characterPrompt).toContain("same character");
      expect(s.characterPrompt).toContain("white background");
      expect(s.characterPrompt).toContain("No text");
    }
    expect(specs[1].characterPrompt).toContain('"중간 문구"');
    // 장 위치에 따라 역할이 다르다: 표지 = 인사 · 소개, 마지막 = 마무리
    expect(specs[0].characterPrompt).toContain("cover");
    expect(specs[1].characterPrompt).toContain("middle slide");
    expect(specs[2].characterPrompt).toContain("last slide");
  });
});
