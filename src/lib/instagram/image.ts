import "server-only";
import sharp from "sharp";
import { env } from "@/lib/env";
import { openai } from "@/lib/ai/structured";
import { assertWithinBudget } from "@/lib/ai/budget";
import { errorMessage } from "@/lib/ai/errors";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { IG_LIMITS } from "./post";

export interface ImageCaller {
  companyId: string;
  timezone: string;
  /** 비용을 누구 앞으로 달지 (디자이너). 없으면 회사 공용 */
  employeeId: string | null;
}

/**
 * 슬라이드 배경 이미지 1장 생성 → 1080×1350 으로 꽉 채워 자른 JPEG.
 * 세로 1024×1536(2:3)으로 받아 가운데 기준으로 4:5 로 자른다.
 */
export async function generateSlideImage(db: AdminSupabase, caller: ImageCaller, prompt: string, slideNo: number): Promise<Buffer> {
  const e = env();
  await assertWithinBudget(db, { companyId: caller.companyId, employeeId: null, dailyBudget: null, timezone: caller.timezone });
  let success = false;
  let error: string | null = null;
  try {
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
    const jpeg = await sharp(Buffer.from(b64, "base64"))
      .resize(IG_LIMITS.width, IG_LIMITS.height, { fit: "cover", position: "attention" })
      .jpeg({ quality: 90 })
      .toBuffer();
    success = true;
    return jpeg;
  } catch (err) {
    error = errorMessage(err);
    throw err;
  } finally {
    const { error: logError } = await db.from("aio_ai_usage").insert({
      company_id: caller.companyId,
      employee_id: caller.employeeId,
      agent: "instagram_image",
      model: e.AI_IMAGE_MODEL,
      purpose: `Instagram 슬라이드 ${slideNo} 이미지`,
      estimated_cost: success ? e.AI_IMAGE_COST_PER_IMAGE : 0,
      success,
      error,
    });
    if (logError) console.error("[ai_usage] insert failed", logError.message);
  }
}
