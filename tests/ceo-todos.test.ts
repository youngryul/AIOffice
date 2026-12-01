import { describe, expect, it } from "vitest";
import {
  compareOpenTodos,
  composeResolutionMessage,
  formatCeoMessages,
  formatOpenTodos,
  higherPriority,
  matchExistingTodo,
} from "@/lib/agents/prompts/ceo-todos";
import { formatCeoRequests, reviewSummaryPrompt, type ReviewSnapshot } from "@/lib/agents/prompts/review";

const open = [{ title: "Tavily API 키 등록하기" }, { title: "다음 분기 콘텐츠 예산 확정하기" }];

describe("matchExistingTodo", () => {
  it("uses the index the model picked (1-based)", () => {
    expect(matchExistingTodo({ title: "검색 API 키 넣어 주기", existing_index: 1 }, open)).toBe(0);
    expect(matchExistingTodo({ title: "예산 결정", existing_index: 2 }, open)).toBe(1);
  });

  it("falls back to title similarity when the model says new or picks an invalid index", () => {
    expect(matchExistingTodo({ title: "Tavily API 키 등록", existing_index: 0 }, open)).toBe(0);
    expect(matchExistingTodo({ title: "Tavily API 키 등록", existing_index: 9 }, open)).toBe(0);
  });

  it("returns -1 for a genuinely new request", () => {
    expect(matchExistingTodo({ title: "노션 워크스페이스 권한 주기", existing_index: 0 }, open)).toBe(-1);
    expect(matchExistingTodo({ title: "아무거나", existing_index: 0 }, [])).toBe(-1);
  });
});

describe("priority helpers", () => {
  it("keeps the more urgent priority", () => {
    expect(higherPriority("normal", "high")).toBe("high");
    expect(higherPriority("high", "low")).toBe("high");
    expect(higherPriority("low", "normal")).toBe("normal");
  });

  it("sorts by priority, then requester count, then newest", () => {
    const rows = [
      { id: "a", priority: "low", requestCount: 3, created_at: "2026-12-01T00:00:00Z" },
      { id: "b", priority: "high", requestCount: 1, created_at: "2026-11-01T00:00:00Z" },
      { id: "c", priority: "normal", requestCount: 1, created_at: "2026-12-01T00:00:00Z" },
      { id: "d", priority: "normal", requestCount: 2, created_at: "2026-11-01T00:00:00Z" },
      { id: "e", priority: "normal", requestCount: 1, created_at: "2026-11-15T00:00:00Z" },
    ];
    expect([...rows].sort(compareOpenTodos).map((r) => r.id)).toEqual(["b", "d", "c", "e", "a"]);
  });
});

describe("messages to employees", () => {
  it("composes done / dismissed messages with an optional note", () => {
    expect(composeResolutionMessage({ status: "done", title: "API 키 등록하기", note: null })).toBe("요청한 「API 키 등록하기」 처리했어요.");
    expect(composeResolutionMessage({ status: "dismissed", title: "유료 툴 구매", note: "  이번 분기는 예산이 없어요. " })).toBe(
      "요청한 「유료 툴 구매」 은(는) 이번에는 진행하지 않기로 했어요.\n이번 분기는 예산이 없어요.",
    );
  });

  it("formats recent messages for the work prompt on one line each", () => {
    const text = formatCeoMessages([{ content: "처리했어요.\n내일부터 써 보세요.", created_at: "2026-12-01T09:00:00Z" }]);
    expect(text).toContain("- (2026-12-01) 처리했어요. 내일부터 써 보세요.");
    expect(formatCeoMessages([])).toBe("");
  });
});

describe("review prompts", () => {
  const snapshot = {
    periodFrom: "2026-11-24T00:00:00Z",
    periodTo: "2026-12-01T00:00:00Z",
    positionLabel: "사원",
    metrics: null,
    previousMetrics: null,
    tasks: { total: 0, done: 0, failed: 0, rejected: 0, open: 0, recent: [] },
    reviewResults: { passed: 0, rejected: 0, needsRevision: 0, notes: [] },
    approvals: { approved: 0, rejected: 0, other: 0, recent: [] },
    outputs: { trends: [], opportunities: [], contents: [] },
    costUsd: 0,
    lastReview: null,
  } satisfies ReviewSnapshot;

  it("handles snapshots taken before the CEO todo feature", () => {
    expect(formatCeoRequests(snapshot)).toBe("CEO 에게 요청해 둔 일 없음");
  });

  it("lists open and answered requests", () => {
    const text = formatCeoRequests({
      ...snapshot,
      ceoRequests: { open: ["예산 확정하기"], resolved: [{ title: "API 키 등록하기", status: "done", note: "등록 완료" }] },
    });
    expect(text).toContain("- 예산 확정하기");
    expect(text).toContain("[처리 완료] API 키 등록하기 — CEO 메모: 등록 완료");
  });

  it("numbers open todos in the summary prompt so the model can merge duplicates", () => {
    expect(formatOpenTodos([])).toBe("(없음)");
    const prompt = reviewSummaryPrompt({
      employeeName: "김하늘",
      snapshot,
      messages: [{ sender: "employee", content: "API 키를 등록해 주시면 좋겠습니다." }],
      openTodos: [{ title: "Tavily API 키 등록하기", requesters: ["박서준"] }],
    });
    expect(prompt).toContain("1. Tavily API 키 등록하기 — 요청한 직원: 박서준");
    expect(prompt).toContain("existing_index");
  });
});
