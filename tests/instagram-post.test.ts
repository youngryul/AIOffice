import { describe, expect, it } from "vitest";
import { buildCaption, buildSlideSpecs, contrastRatio, IG_LIMITS, isPrivateUrl, normalizeHashtags, themeFromGuide, validateCaption } from "@/lib/instagram/post";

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
    expect(buildSlideSpecs({ title: "제목", hook: "훅", body: {} }, { color_palette: [], thumbnail_text: "썸네일" }, null)[0].text).toBe("썸네일");
    expect(buildSlideSpecs({ title: "제목", hook: null, body: {} }, null, null)[0].text).toBe("제목");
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
