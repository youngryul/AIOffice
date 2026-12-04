import "server-only";
import { decryptSecret } from "@/lib/crypto";
import type { AdminSupabase } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

/**
 * Instagram Content Publishing API (Graph API) 최소 클라이언트.
 * - Instagram 로그인 토큰(IG...)  → graph.instagram.com
 * - Facebook 로그인 토큰(EAA...) → graph.facebook.com (+ 페이지에 연결된 IG 비즈니스 계정 ID)
 * 게시 순서: 이미지마다 컨테이너 생성 → (2장 이상이면) 캐러셀 컨테이너 → 처리 완료 대기 → media_publish
 */
export const GRAPH_VERSION = "v23.0";

export type InstagramApiHost = "graph.instagram.com" | "graph.facebook.com";
export type InstagramConnection = Tables<"aio_instagram_connections">;

export class InstagramApiError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "InstagramApiError";
  }
}

export interface InstagramClient {
  host: InstagramApiHost;
  igUserId: string;
  token: string;
}

export function detectApiHost(token: string): InstagramApiHost {
  return token.startsWith("EAA") ? "graph.facebook.com" : "graph.instagram.com";
}

async function call<T>(client: Pick<InstagramClient, "host" | "token">, method: "GET" | "POST", path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`https://${client.host}/${GRAPH_VERSION}/${path}`);
  const body = new URLSearchParams({ ...params, access_token: client.token });
  let res: Response;
  if (method === "GET") {
    url.search = body.toString();
    res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  } else {
    res = await fetch(url, { method: "POST", body, cache: "no-store", signal: AbortSignal.timeout(60_000) });
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_user_msg?: string } } & T;
  if (!res.ok || json.error) {
    const e = json.error;
    throw new InstagramApiError(e?.error_user_msg || e?.message || `Instagram API 오류 (HTTP ${res.status})`, e?.code);
  }
  return json;
}

export interface InstagramProfile {
  igUserId: string;
  username: string | null;
  profilePictureUrl: string | null;
}

/** 토큰 확인 + 계정 정보. Facebook 토큰이면 IG 비즈니스 계정 ID 가 필요하다. */
export async function fetchProfile(host: InstagramApiHost, token: string, igUserId?: string): Promise<InstagramProfile> {
  if (host === "graph.instagram.com") {
    const me = await call<{ user_id?: string; id: string; username?: string; profile_picture_url?: string }>({ host, token }, "GET", "me", {
      fields: "user_id,username,profile_picture_url",
    });
    return { igUserId: me.user_id ?? me.id, username: me.username ?? null, profilePictureUrl: me.profile_picture_url ?? null };
  }
  if (!igUserId) throw new InstagramApiError("Facebook 로그인 토큰을 쓰려면 Instagram 비즈니스 계정 ID 를 함께 입력하세요.");
  const acc = await call<{ id: string; username?: string; profile_picture_url?: string }>({ host, token }, "GET", igUserId, {
    fields: "id,username,profile_picture_url",
  });
  return { igUserId: acc.id, username: acc.username ?? null, profilePictureUrl: acc.profile_picture_url ?? null };
}

export async function getCompanyInstagram(db: AdminSupabase, companyId: string): Promise<{ conn: InstagramConnection; client: InstagramClient } | null> {
  const { data: conn } = await db.from("aio_instagram_connections").select("*").eq("company_id", companyId).maybeSingle();
  if (!conn) return null;
  return { conn, client: { host: conn.api_host as InstagramApiHost, igUserId: conn.ig_user_id, token: decryptSecret(conn.access_token_enc) } };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 컨테이너가 FINISHED 가 될 때까지 기다린다 (Instagram 이 이미지를 내려받아 처리하는 시간) */
async function waitUntilReady(client: InstagramClient, containerId: string, timeoutMs = 60_000) {
  const started = Date.now();
  let delay = 1_500;
  while (Date.now() - started < timeoutMs) {
    const s = await call<{ status_code?: string; status?: string }>(client, "GET", containerId, { fields: "status_code,status" });
    if (s.status_code === "FINISHED" || s.status_code === "PUBLISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") {
      throw new InstagramApiError(`Instagram 이 이미지를 처리하지 못했습니다 (${s.status ?? s.status_code}).`);
    }
    await sleep(delay);
    delay = Math.min(delay * 1.5, 5_000);
  }
  throw new InstagramApiError("Instagram 처리 대기 시간이 초과되었습니다. 잠시 후 다시 시도하세요.");
}

/** 이미지 1장 → 단일 게시물, 2~10장 → 캐러셀. 게시된 media id 와 permalink 를 돌려준다. */
export async function publishImages(client: InstagramClient, imageUrls: string[], caption: string): Promise<{ mediaId: string; permalink: string | null }> {
  if (!imageUrls.length) throw new InstagramApiError("게시할 이미지가 없습니다.");
  let containerId: string;
  if (imageUrls.length === 1) {
    containerId = (await call<{ id: string }>(client, "POST", `${client.igUserId}/media`, { image_url: imageUrls[0], caption })).id;
  } else {
    const children: string[] = [];
    for (const image_url of imageUrls) {
      children.push((await call<{ id: string }>(client, "POST", `${client.igUserId}/media`, { image_url, is_carousel_item: "true" })).id);
    }
    for (const id of children) await waitUntilReady(client, id);
    containerId = (
      await call<{ id: string }>(client, "POST", `${client.igUserId}/media`, { media_type: "CAROUSEL", children: children.join(","), caption })
    ).id;
  }
  await waitUntilReady(client, containerId);
  const { id: mediaId } = await call<{ id: string }>(client, "POST", `${client.igUserId}/media_publish`, { creation_id: containerId });
  let permalink: string | null = null;
  try {
    permalink = (await call<{ permalink?: string }>(client, "GET", mediaId, { fields: "permalink" })).permalink ?? null;
  } catch {
    // permalink 조회 실패는 게시 성공에 영향 없음
  }
  return { mediaId, permalink };
}
