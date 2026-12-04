import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCompany } from "@/lib/services/session";
import { featureFlags } from "@/lib/env";
import { isPrivateUrl } from "@/lib/instagram/post";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/utils";
import { disconnectInstagram } from "./actions";
import { ConnectForm, DraftPanel, PrepareButton } from "./instagram-panels";

export const metadata: Metadata = { title: "Instagram 게시" };
// 게시(컨테이너 생성 → 처리 대기 → publish)가 수십 초 걸릴 수 있다
export const maxDuration = 120;

export default async function InstagramPublishPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, companyId } = await requireCompany();
  const [{ data: idea }, { data: conn }, { data: drafts }] = await Promise.all([
    supabase.from("aio_content_ideas").select("id, title, platform, status").eq("id", id).eq("company_id", companyId).maybeSingle(),
    // 사용자 세션: access_token_enc 컬럼은 SELECT 권한 자체가 없다
    supabase.from("aio_instagram_connections").select("username, ig_user_id, profile_picture_url, connected_at").eq("company_id", companyId).maybeSingle(),
    supabase.from("aio_instagram_publishes").select("*").eq("company_id", companyId).eq("content_idea_id", id).order("created_at", { ascending: false }).limit(5),
  ]);
  if (!idea) notFound();

  const back = (
    <Link href={`/content/${id}`} className="text-xs text-muted-foreground hover:text-foreground">
      ← 콘텐츠 상세
    </Link>
  );

  if (idea.platform !== "instagram") {
    return (
      <div className="grid gap-4">
        {back}
        <EmptyState icon="📷" title="Instagram 콘텐츠가 아닙니다">
          지금은 Instagram 캐러셀 콘텐츠만 바로 게시할 수 있습니다.
        </EmptyState>
      </div>
    );
  }

  const published = (drafts ?? []).filter((d) => d.status === "published");
  const draft = (drafts ?? []).find((d) => d.status !== "published") ?? null;
  const encryptionReady = featureFlags().encryption;

  let blockedReason: string | null = null;
  if (!conn) blockedReason = "먼저 Instagram 계정을 연결하세요.";
  else if (draft?.status === "publishing") blockedReason = "게시가 진행 중입니다. 잠시 후 새로고침하세요.";
  else if (draft?.image_urls.some(isPrivateUrl))
    blockedReason = "이미지가 로컬 Storage(localhost)에 있어 Instagram 이 내려받을 수 없습니다. 배포 환경(공개 Supabase)에서 게시하세요. 미리보기 확인은 가능합니다.";

  return (
    <div className="grid gap-6">
      <div className="grid gap-2">
        {back}
        <PageHeader
          title="Instagram 게시 미리보기"
          description={`"${idea.title}" — 실제로 올라갈 이미지와 캡션입니다. 확인한 뒤 게시 버튼을 누르면 올라갑니다.`}
          actions={<PrepareButton contentId={id} hasDraft={Boolean(draft)} />}
        />
      </div>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        {conn ? (
          <>
            <p className="text-sm">
              연결된 계정 <b>@{conn.username ?? conn.ig_user_id}</b>
              <span className="ml-2 text-xs text-muted-foreground">{formatDateTime(conn.connected_at)} 연결</span>
            </p>
            <form action={disconnectInstagram.bind(null, id)}>
              <Button type="submit" variant="ghost" size="sm">
                연결 해제
              </Button>
            </form>
          </>
        ) : (
          <div className="grid w-full gap-3 lg:grid-cols-2">
            <div className="grid content-start gap-1.5 text-sm">
              <h2 className="font-semibold">Instagram 계정 연결</h2>
              <p className="text-muted-foreground">
                게시하려면 <b>비즈니스 또는 크리에이터</b> 계정과 Meta 개발자 앱의 액세스 토큰이 필요합니다 (권한: instagram_business_basic,
                instagram_business_content_publish). 토큰은 암호화해서 저장합니다.
              </p>
              {!encryptionReady ? <p className="text-rose-600">APP_ENCRYPTION_KEY 환경변수가 없어 토큰을 저장할 수 없습니다.</p> : null}
            </div>
            <ConnectForm contentId={id} />
          </div>
        )}
      </section>

      {draft ? (
        <>
          {draft.status === "failed" && draft.error ? (
            <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">지난 게시 시도 실패: {draft.error}</p>
          ) : null}
          <DraftPanel
            key={draft.id}
            contentId={id}
            draftId={draft.id}
            username={conn?.username ?? null}
            avatarUrl={conn?.profile_picture_url ?? null}
            imageUrls={draft.image_urls}
            caption={draft.caption}
            editable={draft.status === "draft" || draft.status === "failed"}
            canPublish={!blockedReason}
            blockedReason={blockedReason}
          />
        </>
      ) : published.length ? null : (
        <EmptyState icon="📷" title="아직 미리보기가 없습니다">
          &lsquo;게시 미리보기 만들기&rsquo;를 누르면 원고의 슬라이드를 디자이너 색상으로 1080×1350 이미지로 만들고, 캡션 · CTA · 해시태그를 합칩니다.
        </EmptyState>
      )}

      {published.length ? (
        <section className="grid gap-2 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-semibold">게시 기록</h2>
          <ul className="grid gap-1.5 text-sm">
            {published.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <Badge variant="success">게시됨</Badge>
                <span className="text-muted-foreground">{p.published_at ? formatDateTime(p.published_at) : ""}</span>
                <span className="text-muted-foreground">· 이미지 {p.image_urls.length}장</span>
                {p.permalink ? (
                  <a href={p.permalink} target="_blank" rel="noreferrer" className="text-sky-700 underline dark:text-sky-400">
                    게시물 열기
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
