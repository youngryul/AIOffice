import "server-only";
import sharp from "sharp";
import { toFile } from "openai";
import { env } from "@/lib/env";
import { openai } from "@/lib/ai/structured";
import { assertWithinBudget } from "@/lib/ai/budget";
import { errorMessage } from "@/lib/ai/errors";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { IG_LIMITS } from "./post";
import { prepareMascot } from "./mascot";
import type { MascotImage } from "./render";

export interface ImageCaller {
  companyId: string;
  timezone: string;
  /** 비용을 누구 앞으로 달지 (디자이너). 없으면 회사 공용 */
  employeeId: string | null;
}

/** 예산 확인 → 생성 → 성공 · 실패와 비용을 AI 사용량에 기록 */
async function withImageUsage<T>(db: AdminSupabase, caller: ImageCaller, purpose: string, run: () => Promise<T>): Promise<T> {
  const e = env();
  await assertWithinBudget(db, { companyId: caller.companyId, employeeId: null, dailyBudget: null, timezone: caller.timezone });
  let success = false;
  let error: string | null = null;
  try {
    const result = await run();
    success = true;
    return result;
  } catch (err) {
    error = errorMessage(err);
    throw err;
  } finally {
    const { error: logError } = await db.from("aio_ai_usage").insert({
      company_id: caller.companyId,
      employee_id: caller.employeeId,
      agent: "instagram_image",
      model: e.AI_IMAGE_MODEL,
      purpose,
      estimated_cost: success ? e.AI_IMAGE_COST_PER_IMAGE : 0,
      success,
      error,
    });
    if (logError) console.error("[ai_usage] insert failed", logError.message);
  }
}

/**
 * 슬라이드 배경 이미지 1장 생성 → 1080×1350 으로 꽉 채워 자른 JPEG.
 * 세로 1024×1536(2:3)으로 받아 가운데 기준으로 4:5 로 자른다.
 */
export async function generateSlideImage(db: AdminSupabase, caller: ImageCaller, prompt: string, slideNo: number): Promise<Buffer> {
  const e = env();
  return withImageUsage(db, caller, `Instagram 슬라이드 ${slideNo} 배경`, async () => {
    const res = await openai().images.generate({
      model: e.AI_IMAGE_MODEL,
      prompt,
      size: "1024x1536",
      quality: e.AI_IMAGE_QUALITY,
      output_format: "jpeg",
      n: 1,
    });
    const b64 = res.data?.[0]?.b64_json;
    if (!b64) throw new Error("이미지 생성 결과가 비어 있습니다.");
    return sharp(Buffer.from(b64, "base64"))
      .resize(IG_LIMITS.width, IG_LIMITS.height, { fit: "cover", position: "attention" })
      .jpeg({ quality: 90 })
      .toBuffer();
  });
}

/**
 * 소개 캐릭터를 이 슬라이드 상황에 맞는 표정 · 포즈 · 옷으로 다시 그린다.
 * 원본 캐릭터 그림을 참조 이미지로 넘기고, 흰 배경으로 받은 결과에서 배경을 지운다.
 */
export async function drawCharacterPose(
  db: AdminSupabase,
  caller: ImageCaller,
  reference: MascotImage,
  prompt: string,
  slideNo: number,
): Promise<MascotImage> {
  const e = env();
  return withImageUsage(db, caller, `Instagram 슬라이드 ${slideNo} 캐릭터`, async () => {
    // 참조 그림은 투명 배경 PNG 라서, 모델이 헷갈리지 않게 흰 배경 위에 얹어서 넘긴다
    const flat = await sharp(reference.png).flatten({ background: "#ffffff" }).png().toBuffer();
    const res = await openai().images.edit({
      model: e.AI_IMAGE_MODEL,
      image: await toFile(flat, "character.png", { type: "image/png" }),
      prompt,
      size: "1024x1024",
      quality: e.AI_IMAGE_QUALITY,
      background: "opaque",
      output_format: "png",
      n: 1,
    });
    const b64 = res.data?.[0]?.b64_json;
    if (!b64) throw new Error("캐릭터 그림 결과가 비어 있습니다.");
    const png = await prepareMascot(Buffer.from(b64, "base64"));
    const meta = await sharp(png).metadata();
    return { png, width: meta.width ?? 1, height: meta.height ?? 1 };
  });
}
