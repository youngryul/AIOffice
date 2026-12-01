"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2Icon, NotebookPenIcon, SendIcon } from "lucide-react";
import { toast } from "sonner";
import { CritterAvatar } from "@/components/app/critter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form-controls";
import { REVIEW_EMOTION_META } from "@/lib/labels";
import { concludeReview, sendReviewMessage } from "../actions";

export interface ChatMessage {
  id: string;
  sender: string;
  content: string;
  emotion: string | null;
  created_at: string;
}

interface Props {
  reviewId: string;
  employee: { name: string; role: string; avatar: string };
  initialMessages: ChatMessage[];
  open: boolean;
  quickPrompts: string[];
}

const timeOf = (iso: string) => new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export function ReviewChat({ reviewId, employee, initialMessages, open, quickPrompts }: Props) {
  const [messages, setMessages] = useState(initialMessages);
  const [input, setInput] = useState("");
  const [sending, startSend] = useTransition();
  const [concluding, startConclude] = useTransition();
  const scrollRef = useRef<HTMLDivElement>(null);
  const tempSeq = useRef(0);
  const busy = sending || concluding;
  const ceoCount = messages.filter((m) => m.sender === "ceo").length;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, sending]);

  function send(text: string) {
    const content = text.trim();
    if (!content || busy || !open) return;
    const tempId = `temp-${++tempSeq.current}`;
    setMessages((m) => [...m, { id: tempId, sender: "ceo", content, emotion: null, created_at: new Date().toISOString() }]);
    setInput("");
    startSend(async () => {
      const res = await sendReviewMessage(reviewId, content);
      if ("error" in res) {
        toast.error(res.error);
        setMessages((m) => m.filter((x) => x.id !== tempId));
        setInput(content);
        return;
      }
      setMessages((m) => [...m.filter((x) => x.id !== tempId), res.ceo, res.reply]);
    });
  }

  function conclude() {
    startConclude(async () => {
      const res = await concludeReview(reviewId);
      if (res.error) toast.error(res.error);
      else
        toast.success(
          res.ceoTodos
            ? `면담 내용을 정리했어요. ${employee.name} 님의 요청 ${res.ceoTodos}건을 CEO 할 일에 추가했어요.`
            : "면담 내용을 정리했어요. 아래에서 성장 계획을 확인하고 반영하세요.",
        );
    });
  }

  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border-2 bg-card">
      <div ref={scrollRef} className="flex h-[58vh] min-h-96 flex-col gap-4 overflow-y-auto p-4 sm:p-5" aria-live="polite">
        {messages.length === 0 ? (
          <div className="m-auto grid max-w-sm gap-1 text-center text-sm text-muted-foreground">
            <p className="text-3xl" aria-hidden>
              ☕
            </p>
            <p>{employee.name} 님이 자리에 앉았어요. 먼저 말을 걸어 보세요.</p>
            <p className="text-xs">아래 추천 질문을 눌러도 됩니다.</p>
          </div>
        ) : null}

        {messages.map((m) =>
          m.sender === "ceo" ? (
            <div key={m.id} className="flex flex-col items-end gap-1">
              <p className="max-w-[80%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm whitespace-pre-line text-primary-foreground shadow-[0_2px_0_var(--primary-shadow)]">
                {m.content}
              </p>
              <span className="text-[10px] text-muted-foreground">CEO · {timeOf(m.created_at)}</span>
            </div>
          ) : (
            <div key={m.id} className="flex items-start gap-2.5">
              <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
                <CritterAvatar role={employee.role} avatar={employee.avatar} status="meeting" size="sm" />
                {m.emotion && REVIEW_EMOTION_META[m.emotion] ? (
                  <span className="absolute -right-1 -bottom-1 text-sm" title={REVIEW_EMOTION_META[m.emotion].label}>
                    {REVIEW_EMOTION_META[m.emotion].emoji}
                  </span>
                ) : null}
              </span>
              <div className="flex max-w-[80%] flex-col gap-1">
                <span className="text-xs font-medium">{employee.name}</span>
                <p className="rounded-2xl rounded-tl-md border bg-muted/60 px-4 py-2.5 text-sm whitespace-pre-line">{m.content}</p>
                <span className="text-[10px] text-muted-foreground">{timeOf(m.created_at)}</span>
              </div>
            </div>
          ),
        )}

        {sending ? (
          <div className="flex items-center gap-2.5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
              <CritterAvatar role={employee.role} avatar={employee.avatar} status="meeting" size="sm" />
            </span>
            <span className="flex items-center gap-1 rounded-2xl rounded-tl-md border bg-muted/60 px-4 py-3" aria-label={`${employee.name} 님이 답변을 생각하는 중`}>
              <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
            </span>
          </div>
        ) : null}
      </div>

      {open ? (
        <div className="grid gap-3 border-t-2 bg-card/80 p-3 sm:p-4">
          {quickPrompts.length ? (
            <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="추천 질문">
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={busy}
                  onClick={() => send(q)}
                  className="shrink-0 rounded-full border-2 bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          ) : null}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                // 한글 IME 조합 중 Enter 는 글자 확정용 — 전송하지 않는다
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder={`${employee.name} 님에게 피드백이나 질문을 건네 보세요 (Enter 전송 · Shift+Enter 줄바꿈)`}
              maxLength={1000}
              rows={2}
              disabled={busy}
              className="min-h-12 resize-none"
              aria-label="CEO 메시지"
            />
            <Button type="submit" size="icon" disabled={busy || !input.trim()} aria-label="보내기">
              {sending ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
            </Button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {ceoCount === 0 ? "대화를 나눈 뒤 면담을 마무리할 수 있어요." : "충분히 이야기했다면 면담을 마무리하고 잘한 점 · 보완점을 정리하세요."}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={conclude} disabled={busy || ceoCount === 0}>
              {concluding ? <Loader2Icon className="animate-spin" /> : <NotebookPenIcon />}
              {concluding ? "면담 내용을 정리하는 중…" : "면담 마무리"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="border-t-2 px-4 py-3 text-center text-xs text-muted-foreground">마무리된 면담입니다. 대화 기록은 그대로 보관됩니다.</p>
      )}
    </section>
  );
}
