"use client";

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, ExpandIcon, PrinterIcon, RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CritterAvatar } from "@/components/app/critter";
import { completionRate, metricRows, pickHighlights, type ReviewReport } from "@/lib/agents/review-report";
import type { ReviewSnapshot } from "@/lib/agents/prompts/review";
import { makeReviewReport } from "../actions";
import { DailyBarChart, MetricCompareChart } from "./report-charts";

export interface ReportEmployee {
  name: string;
  title: string;
  role: string;
  avatar: string;
}

interface Props {
  reviewId: string;
  report: ReviewReport;
  snapshot: ReviewSnapshot;
  employee: ReportEmployee;
  weekLabel: string;
  canRegenerate: boolean;
}

const usd = (v: number) => (v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(3)}`);

/** 16:9 슬라이드 한 장. 글자 크기는 cqw(슬라이드 폭 기준)라서 화면 · 전체 화면 · 인쇄 어디서나 비율이 같다 */
function Slide({ title, page, total, children }: { title?: string; page: number; total: number; children: ReactNode }) {
  return (
    <div className="report-slide @container relative aspect-video w-full overflow-hidden rounded-2xl border-2 bg-card text-card-foreground">
      <div className="flex h-full flex-col gap-[2cqw] p-[4cqw]">
        {title ? <h3 className="font-[family-name:var(--font-cute)] text-[3.4cqw] leading-tight">{title}</h3> : null}
        <div className="min-h-0 flex-1">{children}</div>
      </div>
      <span className="absolute right-[2.5cqw] bottom-[2cqw] text-[1.2cqw] text-muted-foreground tabular-nums">
        {page} / {total}
      </span>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="grid content-start gap-[0.4cqw] rounded-xl bg-muted/60 p-[1.6cqw]">
      <span className="text-[1.3cqw] text-muted-foreground">{label}</span>
      <span className="text-[3.2cqw] leading-none font-bold tabular-nums">{value}</span>
      {sub ? <span className="text-[1.15cqw] text-muted-foreground">{sub}</span> : null}
    </div>
  );
}

function Comment({ children }: { children: ReactNode }) {
  return children ? <p className="rounded-xl border-l-4 border-primary bg-accent/40 px-[1.6cqw] py-[1cqw] text-[1.55cqw] leading-snug">💬 {children}</p> : null;
}

function buildSlides({ report, snapshot, employee, weekLabel }: Omit<Props, "reviewId" | "canRegenerate">) {
  const n = report.narrative;
  const rate = completionRate(snapshot);
  const rows = metricRows(snapshot);
  const highlights = pickHighlights(report);
  const featured = highlights.length ? highlights : report.data.deliverables.slice(0, 3).map((d) => ({ ...d, why: "" }));
  const overall = snapshot.metrics ? Math.round(snapshot.metrics.overall) : null;

  const slides: { title?: string; body: ReactNode }[] = [
    {
      body: (
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-center gap-[2cqw]">
            <span className="flex size-[11cqw] items-center justify-center rounded-full bg-accent">
              <CritterAvatar role={employee.role} avatar={employee.avatar} status="working" size="lg" />
            </span>
            <div className="grid gap-[0.5cqw]">
              <span className="text-[1.6cqw] text-muted-foreground">주간 성과 보고서 · {weekLabel}</span>
              <span className="text-[2.2cqw] font-semibold">
                {employee.name} · {employee.title} · {snapshot.positionLabel}
              </span>
            </div>
          </div>
          <div className="grid gap-[1.5cqw]">
            <h3 className="font-[family-name:var(--font-cute)] text-[5cqw] leading-tight">{n.headline}</h3>
            <p className="max-w-[80%] text-[1.9cqw] leading-snug text-muted-foreground">{n.summary}</p>
          </div>
          <div className="flex gap-[3cqw] text-[1.5cqw]">
            <span>
              완료 업무 <b className="tabular-nums">{snapshot.tasks.done}</b>건
            </span>
            {overall !== null ? (
              <span>
                종합 성과 <b className="tabular-nums">{overall}</b>점
              </span>
            ) : null}
            <span>
              AI 비용 <b className="tabular-nums">{usd(snapshot.costUsd)}</b>
            </span>
          </div>
        </div>
      ),
    },
    {
      title: "숫자로 본 이번 주",
      body: (
        <div className="grid h-full grid-rows-[auto_1fr_auto] gap-[1.6cqw]">
          <div className="grid grid-cols-4 gap-[1.2cqw]">
            <Kpi label="완료 업무" value={`${snapshot.tasks.done}건`} sub={`전체 ${snapshot.tasks.total}건 · 진행 중 ${snapshot.tasks.open}건`} />
            <Kpi label="완료율" value={rate === null ? "—" : `${rate}%`} sub={snapshot.tasks.failed ? `실패 ${snapshot.tasks.failed}건` : "실패 없음"} />
            <Kpi label="CEO 승인" value={`${snapshot.approvals.approved}건`} sub={`반려 ${snapshot.approvals.rejected}건`} />
            <Kpi label="AI 비용" value={usd(snapshot.costUsd)} sub="최근 7일" />
          </div>
          <div className="grid grid-cols-2 gap-[3cqw]">
            <DailyBarChart title="요일별 완료 업무 (건)" data={report.data.days.map((d) => ({ label: d.label, value: d.done }))} format={(v) => `${v}`} />
            <DailyBarChart title="요일별 AI 비용 (USD)" data={report.data.days.map((d) => ({ label: d.label, value: d.cost }))} format={usd} />
          </div>
          <Comment>{n.numbers_comment}</Comment>
        </div>
      ),
    },
    {
      title: "성과 지표 (최근 30일 · 0~100)",
      body: (
        <div className="grid h-full grid-cols-[1fr_32%] gap-[3cqw]">
          {rows.length ? (
            <MetricCompareChart rows={rows} hasPrevious={Boolean(snapshot.previousMetrics)} />
          ) : (
            <p className="text-[1.6cqw] text-muted-foreground">아직 성과 지표가 집계되지 않았어요.</p>
          )}
          <div className="grid content-center gap-[2cqw]">
            {overall !== null ? <Kpi label="종합 성과" value={`${overall}점`} sub={snapshot.previousMetrics ? `지난 면담 ${Math.round(snapshot.previousMetrics.overall)}점` : "첫 면담"} /> : null}
            <Comment>{n.metrics_comment}</Comment>
          </div>
        </div>
      ),
    },
    {
      title: "주요 결과물",
      body: featured.length ? (
        <ul className="grid grid-cols-3 items-start gap-[1.6cqw]">
          {featured.map((d, i) => (
            <li key={i} className="flex flex-col gap-[0.8cqw] rounded-xl border-2 p-[1.6cqw]">
              <span className="flex items-center justify-between text-[1.2cqw] text-muted-foreground">
                <span className="rounded-full bg-accent px-[0.8cqw] py-[0.2cqw]">{d.kind}</span>
                {d.confidence !== null ? <span className="tabular-nums">신뢰도 {d.confidence}</span> : null}
              </span>
              <span className="line-clamp-2 text-[1.75cqw] font-semibold leading-snug">{d.title}</span>
              <span className="line-clamp-5 text-[1.3cqw] leading-snug text-muted-foreground">{d.summary}</span>
              {d.why ? <span className="border-t pt-[0.8cqw] text-[1.3cqw] leading-snug">👉 {d.why}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[1.8cqw] text-muted-foreground">이번 주에는 남은 결과물이 없어요.</p>
      ),
    },
    {
      title: "잘한 점 · 막힌 점",
      body: (
        <div className="grid grid-cols-2 items-start gap-[2cqw]">
          <div className="grid content-start gap-[1.2cqw] rounded-xl bg-emerald-50 p-[2cqw] dark:bg-emerald-950/40">
            <span className="text-[1.8cqw] font-semibold text-emerald-800 dark:text-emerald-300">✅ 잘한 점</span>
            {n.wins.map((w, i) => (
              <div key={i} className="grid gap-[0.3cqw]">
                <span className="text-[1.6cqw] font-medium">{w.title}</span>
                <span className="text-[1.3cqw] text-muted-foreground">근거: {w.evidence}</span>
              </div>
            ))}
          </div>
          <div className="grid content-start gap-[1.2cqw] rounded-xl bg-amber-50 p-[2cqw] dark:bg-amber-950/40">
            <span className="text-[1.8cqw] font-semibold text-amber-800 dark:text-amber-300">⚠️ 막힌 점</span>
            {n.blockers.length ? (
              n.blockers.map((b, i) => (
                <div key={i} className="grid gap-[0.3cqw]">
                  <span className="text-[1.6cqw] font-medium">{b.title}</span>
                  <span className="text-[1.3cqw] text-muted-foreground">원인: {b.cause}</span>
                </div>
              ))
            ) : (
              <span className="text-[1.5cqw] text-muted-foreground">특별히 막힌 일은 없었어요.</span>
            )}
          </div>
        </div>
      ),
    },
    {
      title: "다음 주 계획",
      body: (
        <div className="grid h-full grid-cols-[1fr_38%] gap-[2.5cqw]">
          <ol className="grid content-start gap-[1.2cqw]">
            {n.next_week.map((x, i) => (
              <li key={i} className="flex gap-[1cqw] text-[1.75cqw] leading-snug">
                <span className="flex size-[2.8cqw] shrink-0 items-center justify-center rounded-full bg-primary text-[1.4cqw] font-bold text-primary-foreground">{i + 1}</span>
                {x}
              </li>
            ))}
          </ol>
          <div className="grid content-start gap-[1.5cqw]">
            {n.ask_ceo ? (
              <div className="grid gap-[0.5cqw] rounded-xl border-2 border-dashed border-primary p-[1.6cqw]">
                <span className="text-[1.4cqw] font-semibold">🙋 CEO 에게 부탁드려요</span>
                <span className="text-[1.5cqw] leading-snug">{n.ask_ceo}</span>
              </div>
            ) : null}
            {snapshot.lastReview?.actionItems.length ? (
              <div className="grid gap-[0.5cqw] rounded-xl bg-muted/60 p-[1.6cqw]">
                <span className="text-[1.3cqw] font-semibold text-muted-foreground">지난 면담에서 약속한 일</span>
                {snapshot.lastReview.actionItems.slice(0, 4).map((x, i) => (
                  <span key={i} className="text-[1.3cqw] leading-snug">
                    ☐ {x}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ),
    },
  ];
  return slides;
}

export function ReportDeck(props: Props) {
  const { reviewId, report, snapshot, employee, weekLabel, canRegenerate } = props;
  const slides = buildSlides({ report, snapshot, employee, weekLabel });
  const [index, setIndex] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [regenerating, startRegenerate] = useTransition();
  const deckRef = useRef<HTMLDivElement>(null);
  const total = slides.length;
  const go = useCallback((d: number) => setIndex((i) => Math.min(total - 1, Math.max(0, i + d))), [total]);

  // 인쇄: 모든 장을 body 바로 아래에 펼쳐 놓고(나머지는 print CSS 로 숨김) 인쇄 창을 연다
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done, { once: true });
    const t = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
      e.preventDefault();
      go(1);
    } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      go(-1);
    }
  };

  const exportPptx = async () => {
    setExporting(true);
    try {
      const { downloadReportPptx } = await import("./report-pptx");
      await downloadReportPptx({ report, snapshot, employee, weekLabel });
    } catch (err) {
      toast.error(`PPT 파일을 만들지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const regenerate = () =>
    startRegenerate(async () => {
      const r = await makeReviewReport(reviewId);
      if (r.error) toast.error(r.error);
      else {
        toast.success("보고서를 새로 만들었어요.");
        setIndex(0);
      }
    });

  const current = slides[index];
  return (
    <div className="grid gap-3">
      <div
        ref={deckRef}
        tabIndex={0}
        onKeyDown={onKey}
        aria-roledescription="슬라이드"
        aria-label={`주간 성과 보고서 ${index + 1} / ${total}`}
        className="rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring [&:fullscreen]:flex [&:fullscreen]:items-center [&:fullscreen]:bg-background [&:fullscreen]:p-8"
      >
        <Slide title={current.title} page={index + 1} total={total}>
          {current.body}
        </Slide>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" onClick={() => go(-1)} disabled={index === 0} aria-label="이전 장">
            <ChevronLeftIcon />
          </Button>
          <div className="flex gap-1 px-1" role="tablist" aria-label="슬라이드 목록">
            {slides.map((s, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`${i + 1}장${s.title ? ` ${s.title}` : " 표지"}`}
                onClick={() => setIndex(i)}
                className={`h-2 rounded-full transition-all ${i === index ? "w-6 bg-primary" : "w-2 bg-muted-foreground/30 hover:bg-muted-foreground/60"}`}
              />
            ))}
          </div>
          <Button type="button" size="icon" variant="outline" onClick={() => go(1)} disabled={index === total - 1} aria-label="다음 장">
            <ChevronRightIcon />
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={() => deckRef.current?.requestFullscreen?.()}>
            <ExpandIcon /> 전체 화면
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setPrinting(true)}>
            <PrinterIcon /> PDF 저장
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={exportPptx} disabled={exporting}>
            <DownloadIcon /> {exporting ? "만드는 중…" : ".pptx 내려받기"}
          </Button>
          {canRegenerate ? (
            <Button type="button" size="sm" variant="ghost" onClick={regenerate} disabled={regenerating}>
              <RefreshCwIcon className={regenerating ? "animate-spin" : undefined} /> {regenerating ? "다시 만드는 중…" : "다시 만들기"}
            </Button>
          ) : null}
        </div>
      </div>

      {printing
        ? createPortal(
            <div className="report-print-root">
              {slides.map((s, i) => (
                <Slide key={i} title={s.title} page={i + 1} total={total}>
                  {s.body}
                </Slide>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/** 보고서가 아직 없을 때 (마이그레이션 전에 시작한 면담, 생성 실패 등) */
export function MakeReportButton({ reviewId }: { reviewId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      onClick={() =>
        start(async () => {
          const r = await makeReviewReport(reviewId);
          if (r.error) toast.error(r.error);
          else toast.success("보고서를 만들었어요.");
        })
      }
      disabled={pending}
    >
      <RefreshCwIcon className={pending ? "animate-spin" : undefined} /> {pending ? "직원이 보고서를 쓰는 중… (30초 정도)" : "📊 이번 주 성과 보고서 만들기"}
    </Button>
  );
}
