import type { Metadata } from "next";
import Link from "next/link";
import { HeartIcon, MessageCircleIcon, SendIcon, BookmarkIcon, MusicIcon } from "lucide-react";
import { requireCompany } from "@/lib/services/session";
import { CONTENT_STATUS_LABELS, PLATFORM_LABELS } from "@/lib/labels";
import { PLATFORMS, UPLOAD_PENDING_STATUSES, type ContentStatus, type Platform } from "@/lib/types/domain";
import { dateInTz } from "@/lib/time";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader, ScorePill } from "@/components/ui/misc";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { CopyButton, MarkUploadedButton, UndoUploadedButton } from "./upload-controls";

export const metadata: Metadata = { title: "업로드 대기함" };

interface ContentBody {
  carousel_title?: string | null;
  slides?: string[];
  caption?: string | null;
  cta?: string | null;
  hashtags?: string[];
  reels_hook?: string | null;
  reels_script?: string | null;
  outline?: string[];
}

interface Item {
  id: string;
  title: string;
  platform: Platform;
  hook: string | null;
  status: ContentStatus;
  scheduled_for: string | null;
  total_score: number;
  body: ContentBody;
}

const PLATFORM_TONE: Record<Platform, string> = {
  instagram: "bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-300",
  threads: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
  blog: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  reels: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
};

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join("\n\n");
const tags = (b: ContentBody) => (b.hashtags ?? []).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");

/** 채널에 그대로 붙여넣을 본문 */
function copyText(c: Item): string {
  const b = c.body;
  switch (c.platform) {
    case "blog":
      return join(c.title, c.hook, ...(b.outline ?? []).map((o) => `## ${o}`), b.caption, b.cta, tags(b));
    case "reels":
      return join(b.caption ?? c.hook, b.cta, tags(b));
    default:
      return join(b.caption ?? c.hook, b.cta, tags(b));
  }
}

export default async function UploadsPage({ searchParams }: { searchParams: Promise<{ platform?: string }> }) {
  const { platform } = await searchParams;
  const { supabase, companyId, company, settings } = await requireCompany();
  const pf = PLATFORMS.includes(platform as Platform) ? (platform as Platform) : null;
  const today = dateInTz(new Date(), settings.timezone);

  const [{ data: pendingRows }, { data: doneRows }, { data: drafts }, { data: conn }] = await Promise.all([
    supabase
      .from("aio_content_ideas")
      .select("id, title, platform, hook, status, scheduled_for, total_score, body")
      .eq("company_id", companyId)
      .in("status", [...UPLOAD_PENDING_STATUSES])
      .order("scheduled_for", { ascending: true, nullsFirst: false })
      .order("total_score", { ascending: false })
      .limit(100),
    supabase.from("aio_content_ideas").select("id, title, platform, published_at").eq("company_id", companyId).eq("status", "PUBLISHED").order("published_at", { ascending: false, nullsFirst: false }).limit(10),
    // Instagram 미리보기를 만들어 둔 콘텐츠는 실제 렌더된 슬라이드 이미지를 보여준다
    supabase.from("aio_instagram_publishes").select("content_idea_id, image_urls, created_at").eq("company_id", companyId).neq("status", "published").order("created_at", { ascending: false }).limit(100),
    supabase.from("aio_instagram_connections").select("username, profile_picture_url").eq("company_id", companyId).maybeSingle(),
  ]);

  const all = (pendingRows ?? []).map((r) => ({ ...r, body: (r.body ?? {}) as ContentBody }) as Item);
  const counts = new Map<Platform, number>();
  for (const c of all) counts.set(c.platform, (counts.get(c.platform) ?? 0) + 1);
  const items = pf ? all.filter((c) => c.platform === pf) : all;
  const slideImages = new Map<string, string[]>();
  for (const d of drafts ?? []) if (!slideImages.has(d.content_idea_id) && d.image_urls.length) slideImages.set(d.content_idea_id, d.image_urls);
  const handle = conn?.username ?? company.name;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="업로드 대기함"
        description="결재를 통과한 콘텐츠를 채널에 올릴 모습 그대로 미리 봅니다. 직접 올린 뒤 ‘업로드 완료’를 누르면 대기함에서 빠집니다."
      />
      <nav className="flex flex-wrap gap-1.5" aria-label="채널">
        <Link href="/uploads" className={cn("rounded-full border px-3 py-1 text-xs", !pf ? "border-primary bg-primary text-primary-foreground" : "bg-card")}>
          전체 {all.length}
        </Link>
        {PLATFORMS.map((p) => (
          <Link key={p} href={`/uploads?platform=${p}`} className={cn("rounded-full border px-3 py-1 text-xs", pf === p ? "border-primary bg-primary text-primary-foreground" : "bg-card")}>
            {PLATFORM_LABELS[p]} {counts.get(p) ?? 0}
          </Link>
        ))}
      </nav>

      {items.length ? (
        <div className="grid gap-5 xl:grid-cols-2">
          {items.map((c) => {
            const overdue = c.scheduled_for !== null && c.scheduled_for < today;
            return (
              <article key={c.id} className="grid content-start gap-4 rounded-2xl border bg-card p-4">
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", PLATFORM_TONE[c.platform])}>{PLATFORM_LABELS[c.platform]}</span>
                      <Badge variant="outline">{CONTENT_STATUS_LABELS[c.status]}</Badge>
                      {c.scheduled_for ? (
                        <Badge variant={overdue ? "danger" : c.scheduled_for === today ? "warning" : "secondary"}>
                          📅 {formatDate(c.scheduled_for)}
                          {overdue ? " · 지남" : c.scheduled_for === today ? " · 오늘" : ""}
                        </Badge>
                      ) : null}
                      <ScorePill value={c.total_score} />
                    </div>
                    <Link href={`/content/${c.id}`} className="font-semibold hover:underline">
                      {c.title}
                    </Link>
                  </div>
                </header>

                <div className="flex justify-center rounded-xl bg-muted/40 p-4">
                  <Preview item={c} handle={handle} avatarUrl={conn?.profile_picture_url ?? null} images={slideImages.get(c.id) ?? []} />
                </div>

                <footer className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <CopyButton text={copyText(c)} label={c.platform === "blog" ? "본문 복사" : "캡션 복사"} />
                    {c.platform === "reels" && c.body.reels_script ? <CopyButton text={join(c.body.reels_hook, c.body.reels_script)} label="대본 복사" /> : null}
                    {c.platform === "instagram" ? (
                      <Link href={`/content/${c.id}/instagram`} className="self-center text-xs text-primary hover:underline">
                        슬라이드 이미지 만들기 →
                      </Link>
                    ) : null}
                  </div>
                  <MarkUploadedButton contentId={c.id} platformLabel={PLATFORM_LABELS[c.platform]} />
                </footer>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState icon="📮" title={pf ? `올릴 ${PLATFORM_LABELS[pf]} 콘텐츠가 없어요` : "올릴 콘텐츠가 없어요"}>
          CEO 결재에서 콘텐츠를 승인하면 여기에 올라옵니다.
        </EmptyState>
      )}

      {doneRows?.length ? (
        <section className="grid gap-2 rounded-2xl border bg-card p-4">
          <h2 className="text-sm font-semibold">최근 업로드 완료</h2>
          <ul className="grid gap-1">
            {doneRows.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-sm">
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", PLATFORM_TONE[d.platform as Platform])}>{PLATFORM_LABELS[d.platform as Platform]}</span>
                <Link href={`/content/${d.id}`} className="flex-1 truncate hover:underline">
                  {d.title}
                </Link>
                <span className="text-xs text-muted-foreground tabular-nums">{formatDateTime(d.published_at)}</span>
                <UndoUploadedButton contentId={d.id} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Preview({ item, handle, avatarUrl, images }: { item: Item; handle: string; avatarUrl: string | null; images: string[] }) {
  switch (item.platform) {
    case "instagram":
      return <InstagramPreview item={item} handle={handle} avatarUrl={avatarUrl} images={images} />;
    case "reels":
      return <ReelsPreview item={item} handle={handle} />;
    case "blog":
      return <BlogPreview item={item} />;
    default:
      return <ThreadsPreview item={item} handle={handle} />;
  }
}

function Avatar({ handle, url, className }: { handle: string; url?: string | null; className?: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className={cn("size-8 rounded-full object-cover", className)} />
  ) : (
    <span className={cn("flex size-8 items-center justify-center rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-violet-600 text-xs font-bold text-white", className)}>
      {handle.slice(0, 1)}
    </span>
  );
}

function Caption({ item, handle }: { item: Item; handle: string }) {
  const b = item.body;
  const text = b.caption ?? item.hook;
  return (
    <div className="grid gap-1 text-sm">
      {text ? (
        <p className="whitespace-pre-line">
          <b className="mr-1">{handle}</b>
          {text}
        </p>
      ) : null}
      {b.cta ? <p>{b.cta}</p> : null}
      {b.hashtags?.length ? <p className="text-sky-700 dark:text-sky-400">{tags(b)}</p> : null}
    </div>
  );
}

function InstagramPreview({ item, handle, avatarUrl, images }: { item: Item; handle: string; avatarUrl: string | null; images: string[] }) {
  const slides = item.body.slides ?? [];
  return (
    <div className="w-full max-w-sm overflow-hidden rounded-xl border bg-background shadow-sm">
      <div className="flex items-center gap-2 px-3 py-2">
        <Avatar handle={handle} url={avatarUrl} />
        <span className="text-sm font-semibold">{handle}</span>
      </div>
      {/* 캐러셀: 가로로 넘겨 보기 */}
      <div className="flex snap-x snap-mandatory overflow-x-auto">
        {images.length
          ? images.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={src} alt={`슬라이드 ${i + 1}`} className="aspect-[4/5] w-full shrink-0 snap-center object-cover" />
            ))
          : (slides.length ? slides : [item.body.carousel_title ?? item.title]).map((s, i) => (
              <div key={i} className="flex aspect-[4/5] w-full shrink-0 snap-center flex-col justify-between bg-gradient-to-br from-pink-50 to-violet-100 p-5 dark:from-pink-950 dark:to-violet-950">
                <span className="text-xs font-semibold text-muted-foreground">
                  {i + 1} / {Math.max(slides.length, 1)}
                </span>
                <p className={cn("font-[family-name:var(--font-cute)] leading-snug", i === 0 ? "text-2xl" : "text-lg")}>{s}</p>
                <span />
              </div>
            ))}
      </div>
      <div className="flex items-center gap-3 px-3 pt-2 text-foreground">
        <HeartIcon className="size-5" />
        <MessageCircleIcon className="size-5" />
        <SendIcon className="size-5" />
        <BookmarkIcon className="ml-auto size-5" />
      </div>
      <div className="max-h-56 overflow-y-auto px-3 pt-1 pb-3">
        <Caption item={item} handle={handle} />
      </div>
    </div>
  );
}

function ReelsPreview({ item, handle }: { item: Item; handle: string }) {
  const b = item.body;
  return (
    <div className="grid w-full max-w-sm gap-3 sm:grid-cols-[180px_1fr]">
      <div className="relative flex aspect-[9/16] flex-col justify-end overflow-hidden rounded-xl bg-gradient-to-b from-zinc-700 to-zinc-950 p-3 text-white shadow-sm">
        <p className="absolute inset-x-3 top-1/3 text-center font-[family-name:var(--font-cute)] text-lg leading-snug drop-shadow">{b.reels_hook ?? item.hook ?? item.title}</p>
        <div className="grid gap-1 text-[11px]">
          <span className="flex items-center gap-1.5 font-semibold">
            <Avatar handle={handle} className="size-5 text-[9px]" /> {handle}
          </span>
          <p className="line-clamp-2 opacity-90">{b.caption ?? item.title}</p>
          <span className="flex items-center gap-1 opacity-80">
            <MusicIcon className="size-3" /> 오리지널 오디오
          </span>
        </div>
      </div>
      <div className="grid content-start gap-2 text-sm">
        {b.reels_script ? (
          <div>
            <p className="text-xs font-semibold text-muted-foreground">대본</p>
            <p className="mt-1 max-h-72 overflow-y-auto whitespace-pre-line">{b.reels_script}</p>
          </div>
        ) : null}
        <div>
          <p className="text-xs font-semibold text-muted-foreground">캡션</p>
          <div className="mt-1">
            <Caption item={item} handle={handle} />
          </div>
        </div>
      </div>
    </div>
  );
}

function BlogPreview({ item }: { item: Item }) {
  const b = item.body;
  return (
    <article className="w-full max-w-xl rounded-xl border bg-background p-6 shadow-sm">
      <h3 className="text-xl leading-snug font-bold">{item.title}</h3>
      {item.hook ? <p className="mt-3 border-l-4 border-sky-400 pl-3 text-muted-foreground">{item.hook}</p> : null}
      <div className="mt-4 grid max-h-96 gap-3 overflow-y-auto text-sm leading-relaxed">
        {b.outline?.map((o, i) => (
          <h4 key={i} className="font-semibold">
            {i + 1}. {o}
          </h4>
        ))}
        {b.caption ? <p className="whitespace-pre-line">{b.caption}</p> : null}
        {b.cta ? <p className="font-medium">{b.cta}</p> : null}
        {b.hashtags?.length ? <p className="text-xs text-sky-700 dark:text-sky-400">{tags(b)}</p> : null}
      </div>
    </article>
  );
}

function ThreadsPreview({ item, handle }: { item: Item; handle: string }) {
  return (
    <div className="flex w-full max-w-sm gap-3 rounded-xl border bg-background p-4 shadow-sm">
      <Avatar handle={handle} />
      <div className="grid min-w-0 gap-1">
        <span className="text-sm font-semibold">{handle}</span>
        <p className="text-sm whitespace-pre-line">{join(item.body.caption ?? item.hook ?? item.title, item.body.cta, tags(item.body))}</p>
      </div>
    </div>
  );
}
