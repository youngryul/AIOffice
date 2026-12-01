import { describe, expect, it } from "vitest";
import { zodTextFormat } from "openai/helpers/zod";
import { ReviewReportNarrativeSchema, type ReviewReportNarrative } from "@/lib/agents/schemas";
import { completionRate, metricRows, parseReviewReport, pickHighlights, reviewReportPrompt, type ReviewReport } from "@/lib/agents/review-report";
import { NOT_IMPLEMENTED, capabilitiesBlock, reviewSummaryPrompt, reviewTurnPrompt, type ReviewSnapshot } from "@/lib/agents/prompts/review";

type JsonSchema = { properties?: Record<string, JsonSchema>; required?: string[]; additionalProperties?: boolean; items?: JsonSchema };
function assertStrict(schema: JsonSchema, path = "$"): void {
  if (schema.properties) {
    expect(schema.additionalProperties, `${path}.additionalProperties`).toBe(false);
    expect(new Set(schema.required ?? []), `${path}.required`).toEqual(new Set(Object.keys(schema.properties)));
    for (const [k, v] of Object.entries(schema.properties)) assertStrict(v, `${path}.${k}`);
  }
  if (schema.items) assertStrict(schema.items, `${path}[]`);
}

const metrics = { overall: 72.4, accuracy: 80, approval_rate: 60, useful_insight: 70, originality: 55, task_completion: 90, content_performance: 40 };
const snapshot: ReviewSnapshot = {
  periodFrom: "2026-11-24T00:00:00.000Z",
  periodTo: "2026-12-01T00:00:00.000Z",
  positionLabel: "사원",
  metrics,
  previousMetrics: { ...metrics, accuracy: 70, originality: 60 },
  tasks: { total: 8, done: 6, failed: 1, rejected: 0, open: 1, recent: [] },
  reviewResults: { passed: 5, rejected: 0, needsRevision: 1, notes: [] },
  approvals: { approved: 2, rejected: 1, other: 0, recent: [] },
  outputs: { trends: [], opportunities: [], contents: [] },
  costUsd: 0.1234,
  lastReview: null,
};

const narrative: ReviewReportNarrative = {
  headline: "리서치 정확도가 올라간 한 주",
  summary: "완료 업무 6건.",
  numbers_comment: "수요일에 몰림",
  metrics_comment: "정확도 상승",
  highlights: [
    { deliverable_index: 1, why: "바로 쓸 수 있음" },
    { deliverable_index: 1, why: "중복" },
    { deliverable_index: 9, why: "범위 밖" },
  ],
  wins: [{ title: "출처 2개 이상", evidence: "정확도 70→80" }],
  blockers: [],
  next_week: ["출처 1개 내용은 보고하지 않기"],
  ask_ceo: "",
};

const report: ReviewReport = {
  version: 1,
  generatedAt: "2026-12-01T00:00:00.000Z",
  data: {
    days: [{ date: "2026-11-30", label: "월 11/30", done: 2, cost: 0.01 }],
    deliverables: [
      { title: "A", kind: "리서치", summary: "a", confidence: 80 },
      { title: "B", kind: "분석", summary: "b", confidence: null },
    ],
  },
  narrative,
};

describe("주간 성과 보고서", () => {
  it("narrative converts to a strict OpenAI JSON schema", () => {
    assertStrict(zodTextFormat(ReviewReportNarrativeSchema, "weekly_review_report").schema as JsonSchema);
  });

  it("parseReviewReport round-trips stored JSON and rejects junk", () => {
    expect(parseReviewReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    expect(parseReviewReport(null)).toBeNull();
    expect(parseReviewReport({ data: {}, narrative: { headline: "" } })).toBeNull();
  });

  it("parseReviewReport cleans malformed rows", () => {
    const r = parseReviewReport({
      ...report,
      data: { days: [{ date: "2026-11-30", label: "월", done: -3, cost: "x" }, "bad"], deliverables: [{ title: "" }, { title: "ok", confidence: "high" }] },
    });
    expect(r?.data.days).toEqual([{ date: "2026-11-30", label: "월", done: 0, cost: 0 }]);
    expect(r?.data.deliverables).toEqual([{ title: "ok", kind: "", summary: "", confidence: null }]);
  });

  it("pickHighlights drops duplicate and out-of-range indexes", () => {
    expect(pickHighlights(report)).toEqual([{ title: "B", kind: "분석", summary: "b", confidence: null, why: "바로 쓸 수 있음" }]);
  });

  it("metricRows excludes overall and computes deltas from the previous review", () => {
    const rows = metricRows(snapshot);
    expect(rows.map((r) => r.key)).not.toContain("overall");
    expect(rows.find((r) => r.key === "accuracy")).toMatchObject({ now: 80, before: 70, delta: 10 });
    expect(rows.find((r) => r.key === "originality")).toMatchObject({ now: 55, before: 60, delta: -5 });
    expect(metricRows({ metrics: null, previousMetrics: null })).toEqual([]);
  });

  it("completionRate is null without tasks", () => {
    expect(completionRate(snapshot)).toBe(75);
    expect(completionRate({ tasks: { ...snapshot.tasks, total: 0, done: 0 } })).toBeNull();
  });

  it("report prompt carries the system numbers and indexed deliverables", () => {
    const p = reviewReportPrompt({ employeeName: "김", snapshot, data: report.data });
    expect(p).toContain("월 11/30: 완료 2건");
    expect(p).toContain("[1] (분석) B");
    expect(p).toContain("숫자 · 성과 · 비율을 새로 만들지 않는다");
  });
});

describe("면담 — 구현되지 않은 기능 안내", () => {
  it("lists what the employee can and cannot do", () => {
    const block = capabilitiesBlock(["웹 검색", "회사 기억"]);
    expect(block).toContain("웹 검색, 회사 기억");
    for (const x of NOT_IMPLEMENTED) expect(block).toContain(x);
    expect(capabilitiesBlock([])).toContain("업무에 쓰는 도구: 없음");
  });

  it("turn prompt includes the capabilities and the fixed notice sentence", () => {
    const p = reviewTurnPrompt({ employeeName: "김", snapshot, messages: [], mode: "reply", toolLabels: ["웹 검색"] });
    expect(p).toContain("## 아직 구현되지 않은 기능");
    expect(p).toContain("⚠️ 이 기능은 아직 구현되어 있지 않아 기능 업데이트가 필요합니다.");
  });

  it("summary prompt turns feature gaps into CEO todos", () => {
    expect(reviewSummaryPrompt({ employeeName: "김", snapshot, messages: [] })).toContain('"기능 업데이트: …"');
  });
});
