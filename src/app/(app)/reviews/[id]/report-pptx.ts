/**
 * 주간 성과 보고서 → .pptx (브라우저에서 생성, 서버 비용 없음).
 * 차트는 PowerPoint 기본 차트로 넣어서 내려받은 뒤에도 값을 확인 · 수정할 수 있다.
 * "내려받기" 를 누를 때만 불러온다 (dynamic import) — 평소 화면 번들에는 들어가지 않는다.
 */
import PptxGenJS from "pptxgenjs";
import { completionRate, metricRows, pickHighlights, type ReviewReport } from "@/lib/agents/review-report";
import type { ReviewSnapshot } from "@/lib/agents/prompts/review";
import type { ReportEmployee } from "./report-deck";

const FONT = "Malgun Gothic";
const INK = "2B2522";
const MUTED = "7A706A";
const PRIMARY = "C24A64"; // 앱의 --primary (oklch 0.58 0.15 10) 근사값
const PREVIOUS = "BDB5AF";
const SOFT = "F6EFEC";

const usd = (v: number) => (v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(3)}`);

export interface ReportPptxParams {
  report: ReviewReport;
  snapshot: ReviewSnapshot;
  employee: ReportEmployee;
  weekLabel: string;
}

/** 내려받기 파일 이름 (Windows 에서 쓸 수 없는 문자 · 공백 제거) */
export function reportFileName(employeeName: string, weekLabel: string): string {
  return `${employeeName}_주간성과보고서_${weekLabel}`.replace(/[\\/:*?"<>|\s]+/g, "_") + ".pptx";
}

export async function downloadReportPptx(params: ReportPptxParams) {
  await buildReportPptx(params).writeFile({ fileName: reportFileName(params.employee.name, params.weekLabel) });
}

/** 6장짜리 프레젠테이션 (표지 · 숫자 · 지표 · 결과물 · 잘한 점/막힌 점 · 다음 주 계획) */
export function buildReportPptx(params: ReportPptxParams): PptxGenJS {
  const { report, snapshot, employee, weekLabel } = params;
  const n = report.narrative;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
  pptx.title = `${employee.name} 주간 성과 보고서 (${weekLabel})`;

  const text = { fontFace: FONT, color: INK };
  const titled = (title: string) => {
    const s = pptx.addSlide();
    s.addText(title, { ...text, x: 0.6, y: 0.4, w: 12, h: 0.7, fontSize: 28, bold: true });
    return s;
  };
  const comment = (s: PptxGenJS.Slide, body: string, y: number) => {
    if (!body) return;
    s.addShape(pptx.ShapeType.rect, { x: 0.6, y, w: 12.1, h: 0.8, fill: { color: SOFT }, line: { color: PRIMARY, width: 0 } });
    s.addShape(pptx.ShapeType.rect, { x: 0.6, y, w: 0.08, h: 0.8, fill: { color: PRIMARY }, line: { color: PRIMARY, width: 0 } });
    s.addText(`💬 ${body}`, { ...text, x: 0.8, y, w: 11.8, h: 0.8, fontSize: 14, valign: "middle" });
  };
  const kpi = (s: PptxGenJS.Slide, x: number, y: number, label: string, value: string, sub: string) => {
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 2.85, h: 1.3, fill: { color: SOFT }, line: { color: SOFT }, rectRadius: 0.12 });
    s.addText(label, { ...text, x: x + 0.2, y: y + 0.1, w: 2.5, h: 0.3, fontSize: 11, color: MUTED });
    s.addText(value, { ...text, x: x + 0.2, y: y + 0.4, w: 2.5, h: 0.55, fontSize: 26, bold: true });
    s.addText(sub, { ...text, x: x + 0.2, y: y + 0.95, w: 2.5, h: 0.3, fontSize: 10, color: MUTED });
  };

  // 1. 표지
  const cover = pptx.addSlide();
  cover.addText(`주간 성과 보고서 · ${weekLabel}`, { ...text, x: 0.8, y: 0.7, w: 11, h: 0.4, fontSize: 14, color: MUTED });
  cover.addText(`${employee.avatar} ${employee.name} · ${employee.title} · ${snapshot.positionLabel}`, { ...text, x: 0.8, y: 1.1, w: 11, h: 0.5, fontSize: 18, bold: true });
  cover.addText(n.headline, { ...text, x: 0.8, y: 2.6, w: 11.5, h: 1.2, fontSize: 40, bold: true, color: PRIMARY });
  cover.addText(n.summary, { ...text, x: 0.8, y: 3.9, w: 10.5, h: 1.2, fontSize: 16, color: MUTED, valign: "top" });
  const overall = snapshot.metrics ? `${Math.round(snapshot.metrics.overall)}점` : "—";
  cover.addText(`완료 업무 ${snapshot.tasks.done}건   ·   종합 성과 ${overall}   ·   AI 비용 ${usd(snapshot.costUsd)}`, {
    ...text,
    x: 0.8,
    y: 6.3,
    w: 11.5,
    h: 0.5,
    fontSize: 14,
  });

  // 2. 숫자로 본 이번 주
  const nums = titled("숫자로 본 이번 주");
  const rate = completionRate(snapshot);
  kpi(nums, 0.6, 1.3, "완료 업무", `${snapshot.tasks.done}건`, `전체 ${snapshot.tasks.total}건 · 진행 중 ${snapshot.tasks.open}건`);
  kpi(nums, 3.68, 1.3, "완료율", rate === null ? "—" : `${rate}%`, snapshot.tasks.failed ? `실패 ${snapshot.tasks.failed}건` : "실패 없음");
  kpi(nums, 6.76, 1.3, "CEO 승인", `${snapshot.approvals.approved}건`, `반려 ${snapshot.approvals.rejected}건`);
  kpi(nums, 9.84, 1.3, "AI 비용", usd(snapshot.costUsd), "최근 7일");
  const labels = report.data.days.map((d) => d.label);
  const barOpts = (title: string, x: number): PptxGenJS.IChartOpts => ({
    x,
    y: 2.8,
    w: 5.9,
    h: 3.1,
    barDir: "col",
    chartColors: [PRIMARY],
    showTitle: true,
    title,
    titleFontFace: FONT,
    titleFontSize: 12,
    titleColor: MUTED,
    showValue: true,
    dataLabelFontSize: 10,
    dataLabelColor: INK,
    catAxisLabelFontFace: FONT,
    catAxisLabelFontSize: 10,
    catAxisLabelColor: MUTED,
    valAxisHidden: true,
    valGridLine: { style: "none" },
    barGapWidthPct: 80,
  });
  nums.addChart(pptx.ChartType.bar, [{ name: "완료 업무", labels, values: report.data.days.map((d) => d.done) }], barOpts("요일별 완료 업무 (건)", 0.6));
  nums.addChart(
    pptx.ChartType.bar,
    [{ name: "AI 비용", labels, values: report.data.days.map((d) => Number(d.cost.toFixed(4))) }],
    { ...barOpts("요일별 AI 비용 (USD)", 6.8), dataLabelFormatCode: "$0.000" },
  );
  comment(nums, n.numbers_comment, 6.2);

  // 3. 성과 지표
  const metrics = titled("성과 지표 (최근 30일 · 0~100)");
  // 가로 막대는 아래에서 위로 그려지므로, 화면과 같은 순서(위→아래)가 되도록 뒤집어 넣는다
  const rows = metricRows(snapshot).reverse();
  if (rows.length) {
    const series = [{ name: "이번 면담", labels: rows.map((r) => r.label), values: rows.map((r) => r.now) }];
    if (snapshot.previousMetrics) series.push({ name: "지난 면담", labels: rows.map((r) => r.label), values: rows.map((r) => r.before ?? 0) });
    metrics.addChart(pptx.ChartType.bar, series, {
      x: 0.6,
      y: 1.3,
      w: 8,
      h: 4.6,
      barDir: "bar",
      chartColors: snapshot.previousMetrics ? [PRIMARY, PREVIOUS] : [PRIMARY],
      showLegend: Boolean(snapshot.previousMetrics),
      legendPos: "t",
      legendFontFace: FONT,
      legendFontSize: 11,
      showValue: true,
      dataLabelFontSize: 10,
      catAxisLabelFontFace: FONT,
      catAxisLabelFontSize: 12,
      valAxisMaxVal: 100,
      valAxisMinVal: 0,
      valAxisHidden: true,
      valGridLine: { style: "none" },
    });
  } else {
    metrics.addText("아직 성과 지표가 집계되지 않았어요.", { ...text, x: 0.6, y: 1.5, w: 8, h: 0.5, fontSize: 16, color: MUTED });
  }
  kpi(metrics, 9.3, 1.6, "종합 성과", overall, snapshot.previousMetrics ? `지난 면담 ${Math.round(snapshot.previousMetrics.overall)}점` : "첫 면담");
  if (n.metrics_comment) metrics.addText(`💬 ${n.metrics_comment}`, { ...text, x: 9.3, y: 3.2, w: 3.4, h: 2.6, fontSize: 13, valign: "top" });

  // 4. 주요 결과물
  const outs = titled("주요 결과물");
  const highlights = pickHighlights(report);
  const featured = highlights.length ? highlights : report.data.deliverables.slice(0, 3).map((d) => ({ ...d, why: "" }));
  if (!featured.length) outs.addText("이번 주에는 남은 결과물이 없어요.", { ...text, x: 0.6, y: 1.5, w: 11, h: 0.5, fontSize: 16, color: MUTED });
  featured.forEach((d, i) => {
    const x = 0.6 + i * 4.1;
    outs.addShape(pptx.ShapeType.roundRect, { x, y: 1.3, w: 3.9, h: 5.4, fill: { color: "FFFFFF" }, line: { color: "E5DDD8", width: 1.5 }, rectRadius: 0.12 });
    outs.addText(`${d.kind}${d.confidence !== null ? `  ·  신뢰도 ${d.confidence}` : ""}`, { ...text, x: x + 0.2, y: 1.45, w: 3.5, h: 0.35, fontSize: 10, color: MUTED });
    outs.addText(d.title, { ...text, x: x + 0.2, y: 1.85, w: 3.5, h: 0.9, fontSize: 15, bold: true, valign: "top" });
    outs.addText(d.summary, { ...text, x: x + 0.2, y: 2.8, w: 3.5, h: 2.6, fontSize: 11, color: MUTED, valign: "top", fit: "shrink" });
    if (d.why) outs.addText(`👉 ${d.why}`, { ...text, x: x + 0.2, y: 5.5, w: 3.5, h: 1.0, fontSize: 11, valign: "top" });
  });

  // 5. 잘한 점 · 막힌 점
  const wb = titled("잘한 점 · 막힌 점");
  const column = (x: number, head: string, fill: string, items: { title: string; sub: string }[], empty: string) => {
    wb.addShape(pptx.ShapeType.roundRect, { x, y: 1.3, w: 5.95, h: 5.4, fill: { color: fill }, line: { color: fill }, rectRadius: 0.12 });
    wb.addText(head, { ...text, x: x + 0.3, y: 1.45, w: 5.4, h: 0.5, fontSize: 18, bold: true });
    const runs: PptxGenJS.TextProps[] = items.length
      ? items.flatMap((it) => [
          { text: it.title, options: { bold: true, fontSize: 15, breakLine: true } },
          { text: it.sub, options: { fontSize: 12, color: MUTED, breakLine: true, paraSpaceAfter: 10 } },
        ])
      : [{ text: empty, options: { fontSize: 14, color: MUTED } }];
    wb.addText(runs, { ...text, x: x + 0.3, y: 2.05, w: 5.4, h: 4.5, valign: "top" });
  };
  column(0.6, "✅ 잘한 점", "E8F6EE", n.wins.map((w) => ({ title: w.title, sub: `근거: ${w.evidence}` })), "—");
  column(6.75, "⚠️ 막힌 점", "FDF3E1", n.blockers.map((b) => ({ title: b.title, sub: `원인: ${b.cause}` })), "특별히 막힌 일은 없었어요.");

  // 6. 다음 주 계획
  const next = titled("다음 주 계획");
  next.addText(
    n.next_week.map((x, i) => ({ text: `${i + 1}.  ${x}`, options: { breakLine: true, paraSpaceAfter: 12 } })),
    { ...text, x: 0.6, y: 1.3, w: 7.4, h: 5.3, fontSize: 17, valign: "top" },
  );
  let y = 1.3;
  if (n.ask_ceo) {
    next.addShape(pptx.ShapeType.roundRect, { x: 8.4, y, w: 4.3, h: 2.1, fill: { color: "FFFFFF" }, line: { color: PRIMARY, width: 1.5, dashType: "dash" }, rectRadius: 0.12 });
    next.addText([
      { text: "🙋 CEO 에게 부탁드려요", options: { bold: true, fontSize: 13, breakLine: true, paraSpaceAfter: 6 } },
      { text: n.ask_ceo, options: { fontSize: 13 } },
    ], { ...text, x: 8.6, y: y + 0.1, w: 3.9, h: 1.9, valign: "top" });
    y += 2.4;
  }
  const promised = snapshot.lastReview?.actionItems.slice(0, 4) ?? [];
  if (promised.length) {
    next.addShape(pptx.ShapeType.roundRect, { x: 8.4, y, w: 4.3, h: 2.4, fill: { color: SOFT }, line: { color: SOFT }, rectRadius: 0.12 });
    next.addText([
      { text: "지난 면담에서 약속한 일", options: { bold: true, fontSize: 12, color: MUTED, breakLine: true, paraSpaceAfter: 6 } },
      ...promised.map((p) => ({ text: `☐ ${p}`, options: { fontSize: 12, breakLine: true } })),
    ], { ...text, x: 8.6, y: y + 0.1, w: 3.9, h: 2.2, valign: "top" });
  }

  return pptx;
}
