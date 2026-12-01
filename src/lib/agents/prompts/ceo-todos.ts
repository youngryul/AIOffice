/**
 * CEO 할 일 — 순수 함수 (프롬프트 텍스트 · 중복 판단 · 직원에게 보낼 메시지 문구).
 *
 * CEO 할 일은 직원이 성과 면담에서 "CEO 가 직접 해 줘야 풀리는 일"을 요청하면 생긴다.
 * 같은 일을 여러 직원이 요청하면 할 일은 하나로 두고 요청자만 늘린다.
 * CEO 가 완료/보류하면 요청한 직원 전원에게 메시지가 가고, 직원의 다음 업무 프롬프트에 들어간다.
 */
import { TITLE_SIMILARITY_THRESHOLD, titleSimilarity } from "../dedupe";

export const CEO_TODO_PRIORITIES = ["high", "normal", "low"] as const;
export type CeoTodoPriority = (typeof CEO_TODO_PRIORITIES)[number];

export const CEO_TODO_STATUSES = ["open", "done", "dismissed"] as const;
export type CeoTodoStatus = (typeof CEO_TODO_STATUSES)[number];
export type CeoTodoResolution = Exclude<CeoTodoStatus, "open">;

const PRIORITY_RANK: Record<CeoTodoPriority, number> = { high: 0, normal: 1, low: 2 };

export function isCeoTodoPriority(v: unknown): v is CeoTodoPriority {
  return typeof v === "string" && (CEO_TODO_PRIORITIES as readonly string[]).includes(v);
}

/** 우선순위가 높은 쪽 (같은 일을 다른 직원이 더 급하게 요청하면 올린다) */
export function higherPriority(a: CeoTodoPriority, b: CeoTodoPriority): CeoTodoPriority {
  return PRIORITY_RANK[a] <= PRIORITY_RANK[b] ? a : b;
}

/** 목록 정렬: 우선순위 → 요청한 직원 수 → 최신순 */
export function compareOpenTodos(
  a: { priority: string; requestCount: number; created_at: string },
  b: { priority: string; requestCount: number; created_at: string },
): number {
  const pa = isCeoTodoPriority(a.priority) ? PRIORITY_RANK[a.priority] : 1;
  const pb = isCeoTodoPriority(b.priority) ? PRIORITY_RANK[b.priority] : 1;
  return pa - pb || b.requestCount - a.requestCount || b.created_at.localeCompare(a.created_at);
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export interface OpenTodoForPrompt {
  title: string;
  requesters: string[];
}

/** 면담 정리 프롬프트용 — 지금 열려 있는 CEO 할 일 (번호는 1부터, existing_index 로 참조) */
export function formatOpenTodos(todos: OpenTodoForPrompt[]): string {
  if (!todos.length) return "(없음)";
  return todos.map((t, i) => `${i + 1}. ${clip(t.title, 100)}${t.requesters.length ? ` — 요청한 직원: ${t.requesters.join(", ")}` : ""}`).join("\n");
}

/**
 * 면담에서 나온 요청이 이미 열려 있는 할 일과 같은 일인지 찾는다.
 * 1) AI 가 고른 번호(existing_index, 1부터)  2) 제목 유사도 폴백. 없으면 -1.
 */
export function matchExistingTodo(request: { title: string; existing_index: number }, openTodos: { title: string }[]): number {
  const picked = Math.trunc(request.existing_index) - 1;
  if (picked >= 0 && picked < openTodos.length) return picked;
  let best = -1;
  let bestScore = TITLE_SIMILARITY_THRESHOLD;
  openTodos.forEach((t, i) => {
    const score = titleSimilarity(t.title, request.title);
    if (score >= bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** CEO → 요청한 직원에게 가는 메시지 본문 */
export function composeResolutionMessage(params: { status: CeoTodoResolution; title: string; note: string | null }): string {
  const title = params.title.trim();
  const head =
    params.status === "done"
      ? `요청한 「${title}」 처리했어요.`
      : `요청한 「${title}」 은(는) 이번에는 진행하지 않기로 했어요.`;
  const note = params.note?.trim();
  return note ? `${head}\n${note}` : head;
}

/** 직원 업무 프롬프트용 — 최근 CEO 메시지 */
export function formatCeoMessages(messages: { content: string; created_at: string }[]): string {
  if (!messages.length) return "";
  return [
    ...messages.map((m) => `- (${m.created_at.slice(0, 10)}) ${clip(m.content.replace(/\s+/g, " ").trim(), 300)}`),
    "CEO 가 처리해 준 일은 앞으로의 업무에 적극 활용하고, 진행하지 않기로 한 일은 다른 방법을 찾는다.",
  ].join("\n");
}
