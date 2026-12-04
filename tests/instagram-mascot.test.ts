import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { prepareMascot } from "@/lib/instagram/mascot";

/** 흰 배경(400×400) 가운데 진한 원(반지름 100) + 원 안의 흰 점(눈 하이라이트) + 멀리 떨어진 옅은 얼룩 */
async function drawing(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
    <rect width="400" height="400" fill="#ffffff"/>
    <circle cx="200" cy="200" r="100" fill="#d9a441" stroke="#222" stroke-width="8"/>
    <circle cx="200" cy="200" r="10" fill="#ffffff"/>
    <rect x="360" y="20" width="6" height="6" fill="#d8d8d8"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function alphaAt(png: Buffer, x: number, y: number) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * 4 + 3];
}

describe("prepareMascot", () => {
  it("바깥 흰 배경은 투명, 캐릭터 안쪽 흰색은 그대로, 떨어진 얼룩은 지우고 캐릭터만 남게 자른다", async () => {
    const out = await prepareMascot(await drawing());
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    // 원(지름 200 + 외곽선) 크기로 잘림 — 얼룩까지 포함했다면 훨씬 넓어진다
    expect(meta.width).toBeGreaterThan(200);
    expect(meta.width).toBeLessThan(230);
    expect(await alphaAt(out, 0, 0)).toBe(0);
    const cx = Math.floor(meta.width! / 2);
    const cy = Math.floor(meta.height! / 2);
    expect(await alphaAt(out, cx, cy)).toBe(255); // 눈 하이라이트(흰 점)는 남는다
  });

  it("흰 배경이 없으면(캐릭터 없음) 알려 준다", async () => {
    const blank = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#ffffff" } }).png().toBuffer();
    await expect(prepareMascot(blank)).rejects.toThrow("캐릭터를 찾지 못했습니다");
  });
});
