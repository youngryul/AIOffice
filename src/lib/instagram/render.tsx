import "server-only";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { IG_LIMITS, type SlideSpec } from "./post";

/**
 * 슬라이드 사양 → 1080×1350 JPEG.
 * Instagram Content Publishing API 는 JPEG 만 받으므로 ImageResponse(PNG) 결과를 sharp 로 변환한다.
 */

const fontCache = new Map<string, ArrayBuffer>();

/** Google Fonts 에서 필요한 글자만 담은 Noto Sans KR 서브셋(TTF)을 받는다. 실패하면 null (og 기본 폰트 로더로 대체). */
async function loadKoreanFont(weight: number, text: string): Promise<ArrayBuffer | null> {
  const chars = [...new Set(text)].sort().join("");
  const key = `${weight}:${chars}`;
  const hit = fontCache.get(key);
  if (hit) return hit;
  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@${weight}&text=${encodeURIComponent(chars)}`;
    // 브라우저 UA 를 보내지 않으면 Google 이 TTF 로 내려준다 (Satori 는 woff2 미지원)
    const css = await (await fetch(cssUrl, { signal: AbortSignal.timeout(10_000) })).text();
    const src = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
    if (!src) return null;
    const data = await (await fetch(src, { signal: AbortSignal.timeout(10_000) })).arrayBuffer();
    if (fontCache.size > 50) fontCache.clear();
    fontCache.set(key, data);
    return data;
  } catch {
    return null;
  }
}

function fontSize(spec: SlideSpec): number {
  const n = spec.text.length;
  if (spec.kind === "cover") return n <= 16 ? 104 : n <= 32 ? 88 : n <= 60 ? 72 : 60;
  return n <= 40 ? 68 : n <= 90 ? 56 : n <= 160 ? 46 : 38;
}

function Slide({ spec }: { spec: SlideSpec }) {
  const { theme } = spec;
  const isLast = spec.index === spec.total - 1;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 96,
        backgroundColor: theme.background,
        color: theme.text,
        fontFamily: "NotoSansKR",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div style={{ width: 72, height: 10, borderRadius: 5, backgroundColor: theme.accent }} />
        {spec.eyebrow ? <div style={{ display: "flex", fontSize: 36, fontWeight: 500, opacity: 0.85 }}>{spec.eyebrow}</div> : null}
      </div>
      <div
        style={{
          display: "flex",
          fontSize: fontSize(spec),
          fontWeight: spec.kind === "cover" ? 800 : 500,
          lineHeight: 1.35,
          letterSpacing: spec.kind === "cover" ? -2 : -1,
          wordBreak: "keep-all",
          whiteSpace: "pre-wrap",
        }}
      >
        {spec.text}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 30, fontWeight: 500, opacity: 0.75 }}>
        <div style={{ display: "flex" }}>{spec.handle ? `@${spec.handle}` : ""}</div>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <span>
            {spec.index + 1} / {spec.total}
          </span>
          {!isLast && spec.total > 1 ? <span style={{ color: theme.accent, fontWeight: 800 }}>→</span> : null}
        </div>
      </div>
    </div>
  );
}

export async function renderSlideJpeg(spec: SlideSpec): Promise<Buffer> {
  const allText = `${spec.text}${spec.eyebrow ?? ""}${spec.handle ?? ""}@0123456789 /→`;
  const [bold, medium] = await Promise.all([loadKoreanFont(800, allText), loadKoreanFont(500, allText)]);
  const fonts = [
    ...(bold ? [{ name: "NotoSansKR", data: bold, weight: 800 as const, style: "normal" as const }] : []),
    ...(medium ? [{ name: "NotoSansKR", data: medium, weight: 500 as const, style: "normal" as const }] : []),
  ];
  const png = await new ImageResponse(<Slide spec={spec} />, {
    width: IG_LIMITS.width,
    height: IG_LIMITS.height,
    ...(fonts.length ? { fonts } : {}),
  }).arrayBuffer();
  return sharp(Buffer.from(png)).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}
