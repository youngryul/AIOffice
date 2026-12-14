import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildReportPptx, reportFileName } from "@/app/(app)/reviews/[id]/report-pptx";
import type { ReviewReport } from "@/lib/agents/review-report";
import type { ReviewSnapshot } from "@/lib/agents/prompts/review";

const metrics = { overall: 72, accuracy: 80, approval_rate: 60, useful_insight: 70, originality: 55, task_completion: 90, content_performance: 40 };
const snapshot: ReviewSnapshot = {
  periodFrom: "2026-11-24T00:00:00Z",
  periodTo: "2026-12-01T00:00:00Z",
  positionLabel: "사원",
  metrics,
  previousMetrics: { ...metrics, accuracy: 70 },
  tasks: { total: 9, done: 7, failed: 1, rejected: 0, open: 1, recent: [] },
  reviewResults: { passed: 6, rejected: 0, needsRevision: 1, notes: [] },
  approvals: { approved: 3, rejected: 1, other: 0, recent: [] },
  outputs: { trends: [], opportunities: [], contents: [] },
  costUsd: 0.4321,
  lastReview: { weekStart: "2026-11-23", growthGoal: null, actionItems: ["출처 2개 이상 확인"] },
};
const report: ReviewReport = {
  version: 1,
  generatedAt: "2026-12-01T00:00:00Z",
  data: {
    days: ["월", "화", "수", "목", "금", "토", "일"].map((w, i) => ({ date: `2026-11-${24 + i}`, label: `${w} 11/${24 + i}`, done: i % 3, cost: i * 0.01 })),
    deliverables: [{ title: "Claude Code 새 기능 정리", kind: "리서치", summary: "요약", confidence: 86 }],
  },
  narrative: {
    headline: "출처 검증으로 정확도를 끌어올린 한 주",
    summary: "완료 업무 7건.",
    numbers_comment: "목요일에 몰림",
    metrics_comment: "정확도 상승",
    highlights: [{ deliverable_index: 0, why: "바로 쓸 수 있음" }],
    wins: [{ title: "출처 2개 이상", evidence: "정확도 70→80" }],
    blockers: [],
    next_week: ["재검색", "요약 3줄"],
    ask_ceo: "웹 검색 한도 증액",
  },
};

describe(".pptx 내보내기", () => {
  it("builds a valid 6-slide deck with native charts", async () => {
    const pptx = buildReportPptx({ report, snapshot, employee: { name: "이서연", title: "AI 트렌드 리서처", role: "ai_trend_researcher", avatar: "🦊" }, weekLabel: "11월 30일 주간" });
    const buf = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
    const zip = await JSZip.loadAsync(buf);
    const files = Object.keys(zip.files);
    expect(files.filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))).toHaveLength(6);
    // 요일별 완료 · 요일별 비용 · 성과 지표 = PowerPoint 차트 3개
    expect(files.filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f))).toHaveLength(3);
    const cover = await zip.file("ppt/slides/slide1.xml")!.async("string");
    expect(cover).toContain("출처 검증으로 정확도를 끌어올린 한 주");
  });

  it("file name is safe for Windows", () => {
    expect(reportFileName("이 서연", "2026년 12월 면담")).toBe("이_서연_월간성과보고서_2026년_12월_면담.pptx");
    expect(reportFileName('a/b:c*?"d', "x")).toBe("a_b_c_d_월간성과보고서_x.pptx");
  });
});
