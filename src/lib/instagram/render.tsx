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
  // 이미지가 주인공이라 글자는 화면 아래 1/3 안에 들어가게 작게
  if (spec.kind === "cover") return n <= 14 ? 92 : n <= 28 ? 76 : n <= 50 ? 62 : 52;
  return n <= 30 ? 56 : n <= 70 ? 46 : n <= 120 ? 40 : 34;
}

function hexToRgba(hex: string, alpha: number) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface MascotImage {
  /** 배경을 지운 PNG */
  png: Buffer;
  width: number;
  height: number;
}

function bubbleFontSize(spec: SlideSpec): number {
  const n = spec.text.length;
  if (spec.kind === "cover") return n <= 14 ? 68 : n <= 28 ? 56 : n <= 50 ? 46 : 40;
  return n <= 30 ? 46 : n <= 70 ? 38 : n <= 120 ? 33 : 29;
}

/** 캐릭터가 말풍선으로 소개하는 아래쪽 영역. 장마다 캐릭터가 왼쪽 · 오른쪽을 번갈아 선다. */
function MascotTalk({ spec, mascot }: { spec: SlideSpec; mascot: { src: string; width: number; height: number } }) {
  const { theme } = spec;
  const onRight = spec.index % 2 === 1;
  const h = spec.kind === "cover" ? 340 : 280;
  const w = Math.round((mascot.width / mascot.height) * h);
  const character = (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img src={mascot.src} width={w} height={h} style={{ flexShrink: 0 }} />
  );
  const bubble = (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, marginBottom: Math.round(h * 0.45), position: "relative" }}>
      {spec.eyebrow ? (
        <div style={{ display: "flex", alignSelf: "flex-start", marginBottom: 16, padding: "8px 22px", borderRadius: 999, backgroundColor: theme.accent, color: "#ffffff", fontSize: 30, fontWeight: 800 }}>
          {spec.eyebrow}
        </div>
      ) : null}
      <div
        style={{
          display: "flex",
          position: "relative",
          padding: "36px 40px",
          borderRadius: 44,
          backgroundColor: "#ffffff",
          color: "#1a1a1a",
          boxShadow: "0 12px 40px rgba(0,0,0,0.28)",
          fontSize: bubbleFontSize(spec),
          fontWeight: spec.kind === "cover" ? 800 : 500,
          lineHeight: 1.35,
          letterSpacing: spec.kind === "cover" ? -1.5 : -0.5,
          wordBreak: "keep-all",
          whiteSpace: "pre-wrap",
        }}
      >
        {spec.text}
        {/* 말풍선 꼬리: 캐릭터 쪽 아래 모서리 */}
        <div
          style={{
            position: "absolute",
            bottom: -18,
            ...(onRight ? { right: 64 } : { left: 64 }),
            width: 44,
            height: 44,
            backgroundColor: "#ffffff",
            transform: "rotate(45deg)",
          }}
        />
      </div>
    </div>
  );
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 820,
        display: "flex",
        alignItems: "flex-end",
        gap: 8,
        padding: "0 48px 56px",
        backgroundImage: "linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.18) 55%, rgba(0,0,0,0.45) 100%)",
      }}
    >
      {onRight ? bubble : character}
      {onRight ? character : bubble}
    </div>
  );
}

/** 이미지 꽉 채움 + 아래쪽 그라데이션 위에 짧은 문구. 이미지가 없으면 테마색 그라데이션으로 대신한다. */
function Slide({ spec, image, mascot }: { spec: SlideSpec; image: string | null; mascot: { src: string; width: number; height: number } | null }) {
  const { theme } = spec;
  const isLast = spec.index === spec.total - 1;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        position: "relative",
        backgroundColor: theme.background,
        // Satori 는 undefined 스타일 값을 문자열로 파싱하다 실패하므로 키 자체를 빼야 한다
        ...(image ? {} : { backgroundImage: `linear-gradient(160deg, ${theme.background} 0%, ${hexToRgba(theme.accent, 0.55)} 100%)` }),
        color: "#ffffff",
        fontFamily: "NotoSansKR",
      }}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
        <img src={image} width={IG_LIMITS.width} height={IG_LIMITS.height} style={{ position: "absolute", top: 0, left: 0 }} />
      ) : null}
      {/* 위: 계정 · 쪽수 */}
      <div style={{ position: "absolute", top: 56, left: 64, right: 64, display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28, fontWeight: 500 }}>
        <div style={{ display: "flex", padding: "8px 20px", borderRadius: 999, backgroundColor: "rgba(0,0,0,0.35)" }}>{spec.handle ? `@${spec.handle}` : " "}</div>
        <div style={{ display: "flex", gap: 12, alignItems: "center", padding: "8px 20px", borderRadius: 999, backgroundColor: "rgba(0,0,0,0.35)" }}>
          <span>
            {spec.index + 1} / {spec.total}
          </span>
          {!isLast && spec.total > 1 ? <span style={{ color: theme.accent, fontWeight: 800 }}>→</span> : null}
        </div>
      </div>
      {/* 아래: 캐릭터가 말풍선으로 소개 · 캐릭터가 없으면 그라데이션 + 문구 */}
      {mascot ? <MascotTalk spec={spec} mascot={mascot} /> : null}
      {mascot ? null : (
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: spec.kind === "cover" ? 760 : 620,
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-end",
          padding: "0 72px 96px",
          backgroundImage: "linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.55) 45%, rgba(0,0,0,0.82) 100%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18, marginBottom: 24 }}>
          <div style={{ width: 64, height: 10, borderRadius: 5, backgroundColor: theme.accent }} />
          {spec.eyebrow ? <div style={{ display: "flex", fontSize: 34, fontWeight: 500, opacity: 0.9 }}>{spec.eyebrow}</div> : null}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: fontSize(spec),
            fontWeight: spec.kind === "cover" ? 800 : 500,
            lineHeight: 1.3,
            letterSpacing: spec.kind === "cover" ? -2 : -1,
            wordBreak: "keep-all",
            whiteSpace: "pre-wrap",
            textShadow: "0 2px 12px rgba(0,0,0,0.45)",
          }}
        >
          {spec.text}
        </div>
      </div>
      )}
    </div>
  );
}

/** background: 슬라이드 배경 이미지(1080×1350 JPEG). 없으면 글 중심 디자인으로 대체. */
export async function renderSlideJpeg(spec: SlideSpec, background: Buffer | null = null, mascot: MascotImage | null = null): Promise<Buffer> {
  const allText = `${spec.text}${spec.eyebrow ?? ""}${spec.handle ?? ""}@0123456789 /→`;
  const [bold, medium] = await Promise.all([loadKoreanFont(800, allText), loadKoreanFont(500, allText)]);
  const fonts = [
    ...(bold ? [{ name: "NotoSansKR", data: bold, weight: 800 as const, style: "normal" as const }] : []),
    ...(medium ? [{ name: "NotoSansKR", data: medium, weight: 500 as const, style: "normal" as const }] : []),
  ];
  const image = background ? `data:image/jpeg;base64,${background.toString("base64")}` : null;
  const mascotSrc = mascot ? { src: `data:image/png;base64,${mascot.png.toString("base64")}`, width: mascot.width, height: mascot.height } : null;
  const png = await new ImageResponse(<Slide spec={spec} image={image} mascot={mascotSrc} />, {
    width: IG_LIMITS.width,
    height: IG_LIMITS.height,
    ...(fonts.length ? { fonts } : {}),
  }).arrayBuffer();
  return sharp(Buffer.from(png)).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}
