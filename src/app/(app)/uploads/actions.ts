"use server";

import { revalidatePath } from "next/cache";
import { requireCompany } from "@/lib/services/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { enqueueNotionSync } from "@/lib/tools/notion";
import { UPLOAD_PENDING_STATUSES } from "@/lib/types/domain";

export interface UploadActionState {
  error?: string;
  ok?: boolean;
}

function refresh(id: string) {
  // 메뉴 배지(레이아웃)까지 다시 계산되도록 레이아웃 단위로 갱신
  revalidatePath("/", "layout");
  revalidatePath(`/content/${id}`);
}

/** CEO 가 블로그 · 릴스 · 인스타에 직접 올린 뒤 "업로드 완료"를 누른다 */
export async function markUploaded(contentId: string): Promise<UploadActionState> {
  const { supabase, companyId } = await requireCompany();
  const { data, error } = await supabase
    .from("aio_content_ideas")
    .update({ status: "PUBLISHED", published_at: new Date().toISOString() })
    .eq("id", contentId)
    .eq("company_id", companyId)
    .in("status", [...UPLOAD_PENDING_STATUSES])
    .select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "이미 완료되었거나 대기 중인 콘텐츠가 아닙니다." };
  await enqueueNotionSync(createAdminClient(), companyId, [{ entityType: "content_idea", entityId: contentId }]);
  refresh(contentId);
  return { ok: true };
}

/** 실수로 완료를 눌렀을 때 대기함으로 되돌린다 (예약일이 있으면 발행 예약, 없으면 작성 중) */
export async function undoUploaded(contentId: string): Promise<UploadActionState> {
  const { supabase, companyId } = await requireCompany();
  const { data: idea } = await supabase.from("aio_content_ideas").select("scheduled_for, status").eq("id", contentId).eq("company_id", companyId).maybeSingle();
  if (!idea || idea.status !== "PUBLISHED") return { error: "되돌릴 수 있는 콘텐츠가 아닙니다." };
  const { error } = await supabase
    .from("aio_content_ideas")
    .update({ status: idea.scheduled_for ? "SCHEDULED" : "WRITING", published_at: null })
    .eq("id", contentId)
    .eq("company_id", companyId);
  if (error) return { error: error.message };
  await enqueueNotionSync(createAdminClient(), companyId, [{ entityType: "content_idea", entityId: contentId }]);
  refresh(contentId);
  return { ok: true };
}
