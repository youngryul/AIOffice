import "server-only";
import sharp from "sharp";

/** 슬라이드에 얹을 캐릭터의 최대 크기 (긴 변) */
const MAX_SIDE = 640;

/**
 * 흰 배경 위에 그린 캐릭터 그림 → 배경이 투명한 PNG.
 * 가장자리에서부터 '밝은 픽셀'만 따라 들어가며 지우므로(flood fill), 캐릭터 안쪽의 흰색(눈동자 하이라이트 등)은 그대로 남는다.
 * 이미 투명 배경인 PNG 는 그대로 자르기 · 줄이기만 한다.
 */
export async function prepareMascot(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);

  const alreadyTransparent = px[3] < 16 && px[(w * h - 1) * 4 + 3] < 16;
  if (!alreadyTransparent) {
    const isBackground = (i: number) => {
      const r = px[i * 4],
        g = px[i * 4 + 1],
        b = px[i * 4 + 2];
      // 거의 흰색 + 채도가 낮은 픽셀 (종이 질감 · 옅은 얼룩 포함)
      return r > 225 && g > 225 && b > 225 && Math.max(r, g, b) - Math.min(r, g, b) < 24;
    };
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    const push = (i: number) => {
      if (!seen[i] && isBackground(i)) {
        seen[i] = 1;
        stack.push(i);
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (stack.length) {
      const i = stack.pop()!;
      px[i * 4 + 3] = 0;
      const x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < w * (h - 1)) push(i + w);
    }
    // 종이 얼룩 · 압축 잡티처럼 떨어져 있는 작은 덩어리는 지우고, 가장 큰 덩어리(캐릭터)만 남긴다
    const label = new Int32Array(w * h);
    let best = 0;
    let bestSize = 0;
    let next = 0;
    for (let start = 0; start < w * h; start++) {
      if (px[start * 4 + 3] === 0 || label[start]) continue;
      next++;
      let size = 0;
      const q = [start];
      label[start] = next;
      while (q.length) {
        const i = q.pop()!;
        size++;
        const x = i % w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j >= 0 && j < w * h && !label[j] && px[j * 4 + 3] !== 0) {
            label[j] = next;
            q.push(j);
          }
        }
      }
      if (size > bestSize) {
        bestSize = size;
        best = next;
      }
    }
    for (let i = 0; i < w * h; i++) {
      if (px[i * 4 + 3] !== 0 && label[i] !== best) {
        px[i * 4 + 3] = 0;
        seen[i] = 1;
      }
    }
    // 외곽선 바로 바깥의 옅은 테두리(안티에일리어싱)를 반투명하게
    for (let i = 0; i < w * h; i++) {
      if (px[i * 4 + 3] === 0) continue;
      const x = i % w;
      const nearBg = (x > 0 && seen[i - 1]) || (x < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < w * (h - 1) && seen[i + w]);
      if (nearBg) {
        const light = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
        if (light > 200) px[i * 4 + 3] = Math.round(255 * (1 - (light - 200) / 55));
      }
    }
  }

  // 투명하지 않은 영역만 잘라낸다 (sharp.trim 은 투명 배경을 안정적으로 다루지 못해 직접 계산)
  let [minX, minY, maxX, maxY] = [w, h, -1, -1];
  for (let i = 0; i < w * h; i++) {
    if (px[i * 4 + 3] < 8) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) throw new Error("캐릭터를 찾지 못했습니다. 흰 배경이나 투명 배경 위의 그림을 올려 주세요.");
  const pad = 4;
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  return sharp(Buffer.from(px.buffer, px.byteOffset, px.length), { raw: { width: w, height: h, channels: 4 } })
    .extract({ left, top, width: Math.min(w, maxX + pad + 1) - left, height: Math.min(h, maxY + pad + 1) - top })
    .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
}
