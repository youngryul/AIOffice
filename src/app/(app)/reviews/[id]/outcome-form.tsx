"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SproutIcon } from "lucide-react";
import { toast } from "sonner";
import { SubmitButton } from "@/components/app/submit-button";
import { Field, Input, Textarea } from "@/components/ui/form-controls";
import { applyReviewOutcome, type ReviewActionState } from "../actions";

const RATING_LABEL = ["", "심각한 문제", "개선 필요", "기대 충족", "기대 이상", "탁월함"];

interface Props {
  reviewId: string;
  employeeName: string;
  defaultRating: number;
  growthGoal: string;
  coachingNote: string;
  applied: boolean;
}

export function OutcomeForm({ reviewId, employeeName, defaultRating, growthGoal, coachingNote, applied }: Props) {
  const [state, action] = useActionState<ReviewActionState, FormData>(applyReviewOutcome.bind(null, reviewId), {});
  const [rating, setRating] = useState(defaultRating);
  const router = useRouter();
  useEffect(() => {
    if (state.error) toast.error(state.error);
    if (state.ok) {
      // 면담 완료 → 알림을 띄우고 면담 목록으로 (Toaster 는 루트 레이아웃에 있어 이동해도 알림이 남는다)
      toast.success(`${employeeName} 님과의 면담을 마쳤어요. 성장 계획은 다음 업무부터 적용됩니다.`);
      router.push("/reviews");
    }
  }, [state, employeeName, router]);

  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="rating" value={rating || ""} />
      <Field label="이번 주 CEO 평가" hint="종합 성과 점수에 20% 반영되고, 승진 후보 판정에도 쓰입니다.">
        <div className="flex items-center gap-2">
          <div className="flex gap-1" role="radiogroup" aria-label="CEO 평가">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`${n}점 ${RATING_LABEL[n]}`}
                onClick={() => setRating(n)}
                className={`text-2xl transition-transform hover:scale-110 ${n <= rating ? "" : "opacity-30 grayscale"}`}
              >
                ⭐
              </button>
            ))}
          </div>
          <span className="text-sm text-muted-foreground">{RATING_LABEL[rating] ?? ""}</span>
        </div>
      </Field>
      <Field label="다음 주 성장 목표">
        <Input name="growth_goal" defaultValue={growthGoal} maxLength={200} />
      </Field>
      <Field label="개선 지침" hint={`반영하면 ${employeeName} 님의 모든 AI 업무 지시에 이 내용이 들어갑니다. 필요하면 직접 고쳐 주세요.`}>
        <Textarea name="coaching_note" defaultValue={coachingNote} maxLength={1500} rows={5} required />
      </Field>
      <div>
        <SubmitButton pendingText="반영 중…" disabled={!rating}>
          <SproutIcon /> {applied ? "성장 계획 다시 반영" : "성장 계획 반영하기"}
        </SubmitButton>
      </div>
    </form>
  );
}
