"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckIcon, CopyIcon, Loader2Icon, RotateCcwIcon, UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { markUploaded, undoUploaded } from "./actions";

/** 올릴 때 바로 붙여넣을 수 있게 텍스트를 복사한다 */
export function CopyButton({ text, label = "복사" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("복사하지 못했습니다. 직접 선택해 복사해 주세요.");
        }
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? "복사됨" : label}
    </Button>
  );
}

/** "업로드 완료" — 누르면 대기함에서 빠지고, 토스트에서 바로 되돌릴 수 있다 */
export function MarkUploadedButton({ contentId, platformLabel }: { contentId: string; platformLabel: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await markUploaded(contentId);
          if (res.error) {
            toast.error(res.error);
            return;
          }
          toast.success(`${platformLabel} 업로드 완료로 표시했어요.`, {
            action: { label: "되돌리기", onClick: () => void undoUploaded(contentId) },
          });
        })
      }
    >
      {pending ? <Loader2Icon className="animate-spin" /> : <UploadIcon />}
      업로드 완료
    </Button>
  );
}

export function UndoUploadedButton({ contentId }: { contentId: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await undoUploaded(contentId);
          if (res.error) toast.error(res.error);
          else toast.success("업로드 대기함으로 되돌렸어요.");
        })
      }
    >
      {pending ? <Loader2Icon className="animate-spin" /> : <RotateCcwIcon />}
      되돌리기
    </Button>
  );
}
