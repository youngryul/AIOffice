import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { parseDesignGuide } from "@/lib/agents/build-design";
import { errorMessage } from "@/lib/ai/errors";
import { buildCaption, buildSlideSpecs, isPrivateUrl, validateCaption, type InstagramContentBody } from "./post";
import sharp from "sharp";
import { renderSlideJpeg, type MascotImage } from "./render";
import { drawCharacterPose, generateSlideImage } from "./image";
import { env } from "@/lib/env";
import { getCompanyInstagram, publishImages } from "./api";

export { INSTAGRAM_BUCKET } from "./constants";
import { INSTAGRAM_BUCKET } from "./constants";

/**
 * 게시 초안 만들기: 슬라이드를 JPEG 로 렌더 → Storage(public) 업로드 → 초안 저장.
 * 미리보기 화면은 이 초안의 이미지 URL 을 그대로 보여주므로 "보이는 것 = 올라가는 것" 이다.
 */
export async function prepareInstagramDraft(db: AdminSupabase, companyId: string, contentId: string): Promise<{ draftId: string; warnings: string[] }> {
  const { data: idea } = await db
    .from("aio_content_ideas")
    .select("id, title, hook, platform, body, design_guide")
    .eq("id", contentId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (!idea) throw new Error("콘텐츠를 찾을 수 없습니다.");
  if (idea.platform !== "instagram") throw new Error("Instagram 콘텐츠만 게시할 수 있습니다.");

  const ig = await getCompanyInstagram(db, companyId);
  const body = (idea.body ?? {}) as InstagramContentBody;
  const guide = parseDesignGuide(idea.design_guide);
  const specs = buildSlideSpecs({ title: idea.title, hook: idea.hook, body }, guide, ig?.conn.username ?? null);

  const warnings: string[] = [];
  const { data: settings } = await db.from("aio_company_settings").select("timezone, instagram_mascot_path").eq("company_id", companyId).maybeSingle();

  // 소개 캐릭터 (있으면 모든 장에서 말풍선으로 소개)
  let mascot: MascotImage | null = null;
  if (settings?.instagram_mascot_path) {
    const { data: file, error } = await db.storage.from(INSTAGRAM_BUCKET).download(settings.instagram_mascot_path);
    if (file) {
      const png = Buffer.from(await file.arrayBuffer());
      const meta = await sharp(png).metadata();
      mascot = { png, width: meta.width ?? 1, height: meta.height ?? 1 };
    } else {
      warnings.push(`소개 캐릭터를 불러오지 못했습니다 (${error?.message ?? "파일 없음"}).`);
    }
  }

  // 슬라이드마다 배경 이미지와 (캐릭터가 있으면) 상황에 맞는 캐릭터 그림을 동시에 만든다.
  // 배경이 실패한 장은 글 중심 디자인, 캐릭터가 실패한 장은 원본 캐릭터로 대체하고 경고로 알린다.
  let backgrounds: (Buffer | null)[] = specs.map(() => null);
  let characters: (MascotImage | null)[] = specs.map(() => mascot);
  if (!env().OPENAI_API_KEY) {
    warnings.push("OPENAI_API_KEY 가 없어 이미지 없이 글 중심으로 만들었습니다.");
  } else {
    const caller = { companyId, timezone: settings?.timezone ?? "Asia/Seoul", employeeId: guide?.designer?.id ?? null };
    const failMsg = (r: PromiseRejectedResult, i: number) => `${i + 1}번(${errorMessage(r.reason).slice(0, 80)})`;
    const [bgResults, charResults] = await Promise.all([
      Promise.allSettled(specs.map((spec) => generateSlideImage(db, caller, spec.imagePrompt, spec.index + 1))),
      mascot
        ? Promise.allSettled(specs.map((spec) => drawCharacterPose(db, caller, mascot, spec.characterPrompt, spec.index + 1)))
        : Promise.resolve(null),
    ]);
    backgrounds = bgResults.map((r) => (r.status === "fulfilled" ? r.value : null));
    const bgFailed = bgResults.flatMap((r, i) => (r.status === "rejected" ? [failMsg(r, i)] : []));
    if (bgFailed.length) warnings.push(`배경 이미지 생성 실패로 글 중심으로 만든 슬라이드: ${bgFailed.join(", ")}`);
    if (charResults) {
      characters = charResults.map((r) => (r.status === "fulfilled" ? r.value : mascot));
      const charFailed = charResults.flatMap((r, i) => (r.status === "rejected" ? [failMsg(r, i)] : []));
      if (charFailed.length) warnings.push(`캐릭터를 새로 그리지 못해 원본 캐릭터를 쓴 슬라이드: ${charFailed.join(", ")}`);
    }
  }

  const stamp = Date.now();
  const paths: string[] = [];
  const urls: string[] = [];
  for (const spec of specs) {
    const jpeg = await renderSlideJpeg(spec, backgrounds[spec.index], characters[spec.index]);
    const path = `${companyId}/${contentId}/${stamp}-${spec.index + 1}.jpg`;
    const { error } = await db.storage.from(INSTAGRAM_BUCKET).upload(path, jpeg, { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`이미지 업로드 실패: ${error.message}`);
    paths.push(path);
    urls.push(db.storage.from(INSTAGRAM_BUCKET).getPublicUrl(path).data.publicUrl);
  }

  // 아직 게시하지 않은 이전 초안과 그 이미지는 정리한다
  const { data: old } = await db
    .from("aio_instagram_publishes")
    .select("id, image_paths")
    .eq("company_id", companyId)
    .eq("content_idea_id", contentId)
    .in("status", ["draft", "failed"]);
  if (old?.length) {
    const oldPaths = old.flatMap((o) => o.image_paths);
    if (oldPaths.length) await db.storage.from(INSTAGRAM_BUCKET).remove(oldPaths);
    await db.from("aio_instagram_publishes").delete().in("id", old.map((o) => o.id));
  }

  const { data: draft, error } = await db
    .from("aio_instagram_publishes")
    .insert({ company_id: companyId, content_idea_id: contentId, image_urls: urls, image_paths: paths, caption: buildCaption(body) })
    .select("id")
    .single();
  if (error || !draft) throw new Error(`초안 저장 실패: ${error?.message ?? "알 수 없는 오류"}`);
  return { draftId: draft.id, warnings };
}

export async function updateDraftCaption(db: AdminSupabase, companyId: string, draftId: string, caption: string) {
  const problems = validateCaption(caption);
  if (problems.length) throw new Error(problems.join(" "));
  const { data } = await db
    .from("aio_instagram_publishes")
    .update({ caption, updated_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("company_id", companyId)
    .in("status", ["draft", "failed"])
    .select("id");
  if (!data?.length) throw new Error("이미 게시되었거나 게시 중인 초안은 수정할 수 없습니다.");
}

/**
 * 초안을 실제로 게시한다. 먼저 상태를 publishing 으로 '조건부' 변경해 버튼을 두 번 눌러도 한 번만 올라가게 한다.
 * 성공하면 성과 기록(aio_content_posts) 한 줄을 만들고 콘텐츠 상태를 PUBLISHED 로 바꾼다.
 */
export async function publishInstagramDraft(
  db: AdminSupabase,
  companyId: string,
  draftId: string,
): Promise<{ permalink: string | null; contentId: string }> {
  const ig = await getCompanyInstagram(db, companyId);
  if (!ig) throw new Error("Instagram 계정이 연결되어 있지 않습니다.");

  const { data: claimed } = await db
    .from("aio_instagram_publishes")
    .update({ status: "publishing", error: null, updated_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("company_id", companyId)
    .in("status", ["draft", "failed"])
    .select("id, content_idea_id, image_urls, caption")
    .maybeSingle();
  if (!claimed) throw new Error("이미 게시되었거나 게시가 진행 중입니다.");

  const fail = async (message: string) => {
    await db.from("aio_instagram_publishes").update({ status: "failed", error: message, updated_at: new Date().toISOString() }).eq("id", draftId);
    return new Error(message);
  };

  const problems = validateCaption(claimed.caption);
  if (problems.length) throw await fail(problems.join(" "));
  if (claimed.image_urls.some(isPrivateUrl)) {
    throw await fail(
      "이미지 주소가 로컬(localhost) 이라 Instagram 서버가 내려받을 수 없습니다. 배포된 Supabase 프로젝트(공개 Storage)에서 게시하세요.",
    );
  }

  let result: { mediaId: string; permalink: string | null };
  try {
    result = await publishImages(ig.client, claimed.image_urls, claimed.caption);
  } catch (err) {
    throw await fail(`Instagram 게시 실패: ${errorMessage(err)}`);
  }

  const now = new Date().toISOString();
  await db
    .from("aio_instagram_publishes")
    .update({ status: "published", ig_media_id: result.mediaId, permalink: result.permalink, published_at: now, updated_at: now })
    .eq("id", draftId);
  await db.from("aio_content_posts").insert({
    company_id: companyId,
    content_idea_id: claimed.content_idea_id,
    platform: "instagram",
    url: result.permalink,
    published_at: now,
  });
  await db.from("aio_content_ideas").update({ status: "PUBLISHED", published_at: now }).eq("id", claimed.content_idea_id).eq("company_id", companyId);
  return { permalink: result.permalink, contentId: claimed.content_idea_id };
}
