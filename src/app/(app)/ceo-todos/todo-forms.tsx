"use client";

import { useState, useTransition } from "react";
import { CheckIcon, Loader2Icon, PlusIcon, SendIcon, Trash2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { SubmitButton } from "@/components/app/submit-button";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/form-controls";
import { CEO_TODO_PRIORITY_META } from "@/lib/labels";
import { CEO_TODO_PRIORITIES } from "@/lib/agents/prompts/ceo-todos";
import { createCeoTodo, deleteCeoTodoAction, resolveCeoTodoAction } from "./actions";

/** 완료 / 진행 안 함 (요청한 직원에게 메시지) + 삭제 */
export function TodoResolvePanel({ todoId, requesterNames }: { todoId: string; requesterNames: string[] }) {
  const [note, setNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();
  const [acting, setActing] = useState<"done" | "dismissed" | "delete" | null>(null);
  const hasRequesters = requesterNames.length > 0;
  const who = requesterNames.length > 2 ? `${requesterNames.slice(0, 2).join(", ")} 외 ${requesterNames.length - 2}명` : requesterNames.join(", ");

  function resolve(status: "done" | "dismissed") {
    setActing(status);
    startTransition(async () => {
      const res = await resolveCeoTodoAction({ todoId, status, note });
      setActing(null);
      if (res.error) return void toast.error(res.error);
      const verb = status === "done" ? "완료했어요" : "진행하지 않기로 했어요";
      toast.success(res.notified ? `${verb}. ${who} 님에게 메시지를 보냈어요.` : `${verb}.`);
    });
  }

  function remove() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setActing("delete");
    startTransition(async () => {
      const res = await deleteCeoTodoAction(todoId);
      setActing(null);
      setConfirmDelete(false);
      if (res.error) toast.error(res.error);
      else toast.success("할 일을 삭제했어요.");
    });
  }

  return (
    <div className="grid gap-2 border-t pt-3">
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={hasRequesters ? `${who} 님에게 함께 전할 말 (선택) — 예: API 키 등록해 뒀어요. 내일부터 써 보세요.` : "처리 메모 (선택)"}
        maxLength={1000}
        rows={2}
        className="min-h-14 resize-none"
        disabled={pending}
        aria-label="처리 메모"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={pending} onClick={() => resolve("done")}>
          {acting === "done" ? <Loader2Icon className="animate-spin" /> : hasRequesters ? <SendIcon /> : <CheckIcon />}
          {hasRequesters ? "완료하고 알리기" : "완료"}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => resolve("dismissed")}>
          {acting === "dismissed" ? <Loader2Icon className="animate-spin" /> : <XIcon />}
          진행 안 함
        </Button>
        <Button
          size="sm"
          variant={confirmDelete ? "destructive" : "ghost"}
          disabled={pending}
          onClick={remove}
          onBlur={() => setConfirmDelete(false)}
          className="ml-auto"
          title="잘못 들어간 할 일을 지웁니다. 직원에게는 알리지 않아요."
        >
          {acting === "delete" ? <Loader2Icon className="animate-spin" /> : <Trash2Icon />}
          {confirmDelete ? "정말 삭제할까요?" : "삭제"}
        </Button>
      </div>
    </div>
  );
}

/** CEO 가 직접 할 일 추가 */
export function AddTodoForm() {
  const [open, setOpen] = useState(false);

  async function submit(formData: FormData) {
    const res = await createCeoTodo(formData);
    if (res.error) return void toast.error(res.error);
    toast.success("할 일을 추가했어요.");
    setOpen(false);
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PlusIcon /> 직접 추가
      </Button>
    );
  }

  return (
    <form action={submit} className="grid gap-3 rounded-2xl border-2 bg-card p-4 sm:grid-cols-[1fr_8rem]">
      <Field label="할 일">
        <Input name="title" required maxLength={200} placeholder="예: 다음 분기 콘텐츠 예산 확정하기" autoFocus />
      </Field>
      <Field label="우선순위">
        <NativeSelect name="priority" defaultValue="normal">
          {CEO_TODO_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {CEO_TODO_PRIORITY_META[p].label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="메모" className="sm:col-span-2">
        <Textarea name="detail" maxLength={1000} rows={2} className="min-h-14" placeholder="배경이나 참고할 내용 (선택)" />
      </Field>
      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton size="sm" pendingText="추가 중…">
          <PlusIcon /> 추가
        </SubmitButton>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          취소
        </Button>
      </div>
    </form>
  );
}
