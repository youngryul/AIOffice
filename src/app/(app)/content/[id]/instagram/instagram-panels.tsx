"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { BookmarkIcon, ChevronLeftIcon, ChevronRightIcon, HeartIcon, MessageCircleIcon, SendIcon } from "lucide-react";
import { Field, Input, Textarea } from "@/components/ui/form-controls";
import { SubmitButton } from "@/components/app/submit-button";
import { cn } from "@/lib/utils";
import { IG_LIMITS, validateCaption } from "@/lib/instagram/post";
import { connectInstagram, prepareDraft, publishDraft, removeMascot, saveCaption, uploadMascot, type InstagramActionState } from "./actions";

function useResultToast(state: InstagramActionState) {
  useEffect(() => {
    if (state.error) toast.error(state.error);
    if (state.message) toast.success(state.message);
  }, [state]);
}

export function ConnectForm({ contentId }: { contentId: string }) {
  const [state, action] = useActionState<InstagramActionState, FormData>(connectInstagram.bind(null, contentId), {});
  useResultToast(state);
  return (
    <form action={action} className="grid gap-3">
      <Field label="액세스 토큰" hint="Meta 개발자 앱 → Instagram API → '액세스 토큰 생성' 에서 받은 장기 토큰 (IG... 또는 EAA...)">
        <Input name="token" type="password" autoComplete="off" placeholder="IGAA..." />
      </Field>
      <Field label="Instagram 비즈니스 계정 ID (Facebook 토큰일 때만)" hint="IG 로 시작하는 Instagram 로그인 토큰이면 비워 두세요.">
        <Input name="ig_user_id" inputMode="numeric" placeholder="1784..." />
      </Field>
      <SubmitButton pendingText="확인 중…" className="w-fit">
        Instagram 연결
      </SubmitButton>
    </form>
  );
}

export function MascotForm({ contentId, mascotUrl }: { contentId: string; mascotUrl: string | null }) {
  const [state, action] = useActionState<InstagramActionState, FormData>(uploadMascot.bind(null, contentId), {});
  useResultToast(state);
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex size-24 items-center justify-center rounded-xl border bg-[repeating-conic-gradient(#e5e7eb_0_25%,transparent_0_50%)] bg-[length:16px_16px]">
        {mascotUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mascotUrl} alt="소개 캐릭터" className="max-h-20 max-w-20 object-contain" />
        ) : (
          <span className="text-xs text-muted-foreground">없음</span>
        )}
      </div>
      <form action={action} className="flex flex-wrap items-end gap-2">
        <Field label="캐릭터 그림" hint="흰 배경 또는 투명 배경 PNG · JPG · WEBP (8MB 이하). 흰 배경은 자동으로 지웁니다.">
          <Input name="mascot" type="file" accept="image/png,image/jpeg,image/webp" required />
        </Field>
        <SubmitButton size="sm" className="h-9" pendingText="배경 지우는 중…">
          {mascotUrl ? "바꾸기" : "올리기"}
        </SubmitButton>
      </form>
      {mascotUrl ? (
        <form action={removeMascot.bind(null, contentId)}>
          <SubmitButton variant="ghost" size="sm" className="h-9">
            캐릭터 빼기
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}

export function PrepareButton({ contentId, hasDraft }: { contentId: string; hasDraft: boolean }) {
  const [state, action] = useActionState<InstagramActionState>(prepareDraft.bind(null, contentId), {});
  useResultToast(state);
  return (
    <form action={action}>
      <SubmitButton variant={hasDraft ? "outline" : "default"} pendingText="AI 이미지 만드는 중… (최대 1~2분)">
        {hasDraft ? "미리보기 다시 만들기" : "게시 미리보기 만들기"}
      </SubmitButton>
    </form>
  );
}

interface DraftProps {
  contentId: string;
  draftId: string;
  username: string | null;
  avatarUrl: string | null;
  imageUrls: string[];
  caption: string;
  editable: boolean;
  canPublish: boolean;
  blockedReason: string | null;
}

/** 인스타 피드 모양 미리보기 + 캡션 수정 + 게시 버튼 */
export function DraftPanel({ contentId, draftId, username, avatarUrl, imageUrls, caption: saved, editable, canPublish, blockedReason }: DraftProps) {
  const [caption, setCaption] = useState(saved);
  const [slide, setSlide] = useState(0);
  const [saveState, saveAction] = useActionState<InstagramActionState, FormData>(saveCaption.bind(null, contentId, draftId), {});
  const [pubState, pubAction] = useActionState<InstagramActionState>(publishDraft.bind(null, contentId, draftId), {});
  useResultToast(saveState);
  useResultToast(pubState);
  // 저장된 캡션이 서버에서 바뀌면 편집 중인 값도 맞춘다 (렌더 중 상태 조정 패턴)
  const [lastSaved, setLastSaved] = useState(saved);
  if (saved !== lastSaved) {
    setLastSaved(saved);
    setCaption(saved);
  }

  const dirty = caption !== saved;
  const problems = validateCaption(caption);
  const name = username ?? "내 계정";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_1fr]">
      {/* 피드 미리보기 */}
      <article className="overflow-hidden rounded-xl border bg-white text-[#0f1419] shadow-sm dark:bg-black dark:text-white">
        <header className="flex items-center gap-2.5 px-3 py-2.5">
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" className="size-8 rounded-full object-cover" />
          ) : (
            <div className="size-8 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-violet-600" />
          )}
          <span className="text-sm font-semibold">{name}</span>
        </header>
        <div className="relative aspect-[4/5] bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrls[slide]} alt={`슬라이드 ${slide + 1}`} className="size-full object-cover" />
          {imageUrls.length > 1 ? (
            <>
              <span className="absolute top-3 right-3 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white tabular-nums">
                {slide + 1}/{imageUrls.length}
              </span>
              {slide > 0 ? (
                <button type="button" onClick={() => setSlide(slide - 1)} aria-label="이전 슬라이드" className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-white/80 p-1 text-black shadow">
                  <ChevronLeftIcon className="size-4" />
                </button>
              ) : null}
              {slide < imageUrls.length - 1 ? (
                <button type="button" onClick={() => setSlide(slide + 1)} aria-label="다음 슬라이드" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-white/80 p-1 text-black shadow">
                  <ChevronRightIcon className="size-4" />
                </button>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="grid gap-2 px-3 py-2.5">
          <div className="relative flex items-center gap-3.5">
            <HeartIcon className="size-6" />
            <MessageCircleIcon className="size-6" />
            <SendIcon className="size-6" />
            {imageUrls.length > 1 ? (
              <div className="absolute left-1/2 flex -translate-x-1/2 gap-1">
                {imageUrls.map((_, i) => (
                  <span key={i} className={cn("size-1.5 rounded-full", i === slide ? "bg-sky-500" : "bg-zinc-300 dark:bg-zinc-600")} />
                ))}
              </div>
            ) : null}
            <BookmarkIcon className="ml-auto size-6" />
          </div>
          <p className="text-sm break-words whitespace-pre-line">
            <span className="mr-1.5 font-semibold">{name}</span>
            {caption.split(/(#[\p{L}\p{N}_]+)/u).map((part, i) =>
              part.startsWith("#") ? (
                <span key={i} className="text-sky-700 dark:text-sky-400">
                  {part}
                </span>
              ) : (
                part
              ),
            )}
          </p>
        </div>
      </article>

      {/* 확인 · 수정 · 게시 */}
      <div className="grid content-start gap-5">
        <section className="grid gap-2">
          <h2 className="text-sm font-semibold">올라갈 이미지 ({imageUrls.length}장, 1080×1350 JPEG)</h2>
          <ol className="grid grid-cols-5 gap-2">
            {imageUrls.map((url, i) => (
              <li key={url}>
                <button type="button" onClick={() => setSlide(i)} className={cn("block overflow-hidden rounded-md border-2", i === slide ? "border-primary" : "border-transparent")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`슬라이드 ${i + 1} 썸네일`} className="aspect-[4/5] w-full object-cover" />
                </button>
              </li>
            ))}
          </ol>
        </section>

        <form action={saveAction} className="grid gap-2">
          <Field label={`캡션 (${caption.length.toLocaleString()} / ${IG_LIMITS.captionChars.toLocaleString()}자)`}>
            <Textarea name="caption" value={caption} onChange={(e) => setCaption(e.target.value)} rows={10} disabled={!editable} />
          </Field>
          {problems.length ? <p className="text-xs text-rose-600">{problems.join(" ")}</p> : null}
          <SubmitButton variant="outline" size="sm" className="w-fit" disabled={!editable || !dirty || problems.length > 0} pendingText="저장 중…">
            캡션 저장
          </SubmitButton>
        </form>

        <section className="grid gap-3 rounded-xl border border-pink-200 bg-pink-50/60 p-4 dark:border-pink-900 dark:bg-pink-950/30">
          <p className="text-sm">
            게시 버튼을 누르면 위 이미지 {imageUrls.length}장과 캡션이 <b>@{name}</b> 계정에 바로 올라갑니다. 게시 후에는 이 화면에서 되돌릴 수 없습니다.
          </p>
          {blockedReason ? <p className="text-sm text-rose-700 dark:text-rose-300">{blockedReason}</p> : null}
          {dirty ? <p className="text-xs text-amber-700 dark:text-amber-300">캡션을 바꿨습니다. 먼저 저장해야 게시할 수 있습니다.</p> : null}
          <form
            action={pubAction}
            onSubmit={(e) => {
              if (!confirm(`@${name} 계정에 지금 게시할까요? (이미지 ${imageUrls.length}장)`)) e.preventDefault();
            }}
          >
            <SubmitButton disabled={!canPublish || dirty || problems.length > 0} pendingText="Instagram 에 올리는 중… (최대 1분)" className="bg-gradient-to-r from-pink-500 to-violet-600 text-white hover:opacity-90">
              Instagram 에 게시
            </SubmitButton>
          </form>
          {pubState.permalink ? (
            <a href={pubState.permalink} target="_blank" rel="noreferrer" className="text-sm font-medium text-sky-700 underline dark:text-sky-400">
              게시물 보러 가기 →
            </a>
          ) : null}
        </section>
      </div>
    </div>
  );
}
