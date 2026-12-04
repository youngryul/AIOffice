"use server";

import { revalidatePath } from "next/cache";
import { requireCompany } from "@/lib/services/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptSecret } from "@/lib/crypto";
import { errorMessage } from "@/lib/ai/errors";
import { enqueueNotionSync } from "@/lib/tools/notion";
import { detectApiHost, fetchProfile } from "@/lib/instagram/api";
import { prepareInstagramDraft, publishInstagramDraft, updateDraftCaption } from "@/lib/instagram/service";

export interface InstagramActionState {
  error?: string;
  message?: string;
  permalink?: string | null;
}

function refresh(contentId: string) {
  revalidatePath(`/content/${contentId}/instagram`);
  revalidatePath(`/content/${contentId}`);
  revalidatePath("/content");
}

/** 액세스 토큰으로 Instagram 계정 연결 (토큰은 암호화 저장, 클라이언트로 다시 내려가지 않는다) */
export async function connectInstagram(contentId: string, _prev: InstagramActionState, formData: FormData): Promise<InstagramActionState> {
  const { companyId } = await requireCompany();
  const token = String(formData.get("token") ?? "").trim();
  const igUserIdInput = String(formData.get("ig_user_id") ?? "").trim() || undefined;
  if (!token) return { error: "액세스 토큰을 입력하세요." };
  const host = detectApiHost(token);
  try {
    const profile = await fetchProfile(host, token, igUserIdInput);
    await createAdminClient()
      .from("aio_instagram_connections")
      .upsert(
        {
          company_id: companyId,
          api_host: host,
          ig_user_id: profile.igUserId,
          username: profile.username,
          profile_picture_url: profile.profilePictureUrl,
          access_token_enc: encryptSecret(token),
          status: "connected",
          last_error: null,
          connected_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "company_id" },
      );
    refresh(contentId);
    return { message: `@${profile.username ?? profile.igUserId} 계정이 연결되었습니다. 미리보기를 다시 만들면 계정 이름이 슬라이드에 들어갑니다.` };
  } catch (err) {
    return { error: `Instagram 연결 실패: ${errorMessage(err)}` };
  }
}

export async function disconnectInstagram(contentId: string) {
  const { supabase, companyId } = await requireCompany();
  await supabase.from("aio_instagram_connections").delete().eq("company_id", companyId);
  refresh(contentId);
}

export async function prepareDraft(contentId: string): Promise<InstagramActionState> {
  const { companyId } = await requireCompany();
  try {
    await prepareInstagramDraft(createAdminClient(), companyId, contentId);
    refresh(contentId);
    return { message: "미리보기를 만들었습니다. 이미지와 캡션을 확인한 뒤 게시하세요." };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function saveCaption(contentId: string, draftId: string, _prev: InstagramActionState, formData: FormData): Promise<InstagramActionState> {
  const { companyId } = await requireCompany();
  try {
    await updateDraftCaption(createAdminClient(), companyId, draftId, String(formData.get("caption") ?? ""));
    refresh(contentId);
    return { message: "캡션을 저장했습니다." };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function publishDraft(contentId: string, draftId: string): Promise<InstagramActionState> {
  const { companyId } = await requireCompany();
  const db = createAdminClient();
  try {
    const { permalink } = await publishInstagramDraft(db, companyId, draftId);
    await enqueueNotionSync(db, companyId, [{ entityType: "content_idea", entityId: contentId }]);
    refresh(contentId);
    revalidatePath("/content/calendar");
    return { message: "Instagram 에 게시했습니다!", permalink };
  } catch (err) {
    refresh(contentId);
    return { error: errorMessage(err) };
  }
}
