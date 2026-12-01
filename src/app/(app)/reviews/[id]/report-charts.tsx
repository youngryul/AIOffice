"use client";

import { useState } from "react";
import type { MetricRow } from "@/lib/agents/review-report";

/**
 * 보고서 차트 (SVG). 숫자는 모두 코드가 DB 로 집계한 값이다.
 * - 막대: 한 계열 → 범례 없이 제목이 계열 이름. 가장 큰 값만 직접 라벨, 나머지는 hover 툴팁.
 * - 지표 비교: 이번(진한 색) vs 지난 면담(연한 회색) → 범례 + 표 대체 텍스트.
 */

interface BarDatum {
  label: string;
  value: number;
}

const PRIMARY = "var(--primary)";
const PREVIOUS = "color-mix(in oklch, var(--muted-foreground) 45%, transparent)";

/** 위쪽만 4px 둥근 막대 (바닥선에 붙는다) */
function barPath(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

export function DailyBarChart({ title, data, format }: { title: string; data: BarDatum[]; format: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320;
  const H = 150;
  const top = 18;
  const bottom = 22;
  const plotH = H - top - bottom;
  const max = Math.max(...data.map((d) => d.value), 0);
  const slot = W / Math.max(data.length, 1);
  const barW = Math.min(26, slot * 0.55);
  const maxIndex = max > 0 ? data.findIndex((d) => d.value === max) : -1;

  return (
    <figure className="grid gap-[0.6cqw]">
      <figcaption className="text-[1.5cqw] font-semibold text-muted-foreground">{title}</figcaption>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${format(d.value)}`).join(", ")}`}>
          <line x1={0} x2={W} y1={top + plotH} y2={top + plotH} stroke="var(--border)" strokeWidth={1} />
          {data.map((d, i) => {
            const h = max > 0 ? (d.value / max) * plotH : 0;
            const x = i * slot + (slot - barW) / 2;
            const y = top + plotH - h;
            return (
              <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                {/* 막대보다 넓은 hover 영역 */}
                <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
                <path d={barPath(x, y, barW, h)} fill={PRIMARY} opacity={hover === null || hover === i ? 1 : 0.45} />
                {h === 0 ? <line x1={x} x2={x + barW} y1={top + plotH - 1} y2={top + plotH - 1} stroke={PRIMARY} strokeWidth={2} opacity={0.35} /> : null}
                {i === maxIndex || hover === i ? (
                  <text x={x + barW / 2} y={y - 5} textAnchor="middle" className="fill-foreground text-[11px] font-semibold tabular-nums">
                    {format(d.value)}
                  </text>
                ) : null}
                <text x={i * slot + slot / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

export function MetricCompareChart({ rows, hasPrevious }: { rows: MetricRow[]; hasPrevious: boolean }) {
  const [hover, setHover] = useState<string | null>(null);
  return (
    <figure className="grid content-center gap-[1.4cqw]">
      {hasPrevious ? (
        <div className="flex gap-[2cqw] text-[1.3cqw] text-muted-foreground" aria-hidden>
          <span className="flex items-center gap-[0.5cqw]">
            <span className="inline-block size-[1.1cqw] rounded-sm" style={{ background: PRIMARY }} /> 이번 면담
          </span>
          <span className="flex items-center gap-[0.5cqw]">
            <span className="inline-block size-[1.1cqw] rounded-sm" style={{ background: PREVIOUS }} /> 지난 면담
          </span>
        </div>
      ) : null}
      <ul className="grid gap-[1.1cqw]">
        {rows.map((r) => (
          <li
            key={r.key}
            className="grid grid-cols-[22%_1fr_12%] items-center gap-[1.2cqw]"
            onMouseEnter={() => setHover(r.key)}
            onMouseLeave={() => setHover(null)}
            title={`${r.label}: ${r.now}${r.before !== null ? ` (지난 면담 ${r.before})` : ""}`}
          >
            <span className="truncate text-[1.45cqw]">{r.label}</span>
            <span className={`grid gap-[0.3cqw] transition-opacity ${hover && hover !== r.key ? "opacity-50" : ""}`}>
              <span className="block h-[1.4cqw] rounded-r-[4px] bg-muted">
                <span className="block h-full rounded-r-[4px]" style={{ width: `${Math.min(100, Math.max(0, r.now))}%`, background: PRIMARY }} />
              </span>
              {hasPrevious && r.before !== null ? (
                <span className="block h-[0.8cqw] rounded-r-[4px]" style={{ width: `${Math.min(100, Math.max(0, r.before))}%`, background: PREVIOUS }} />
              ) : null}
            </span>
            <span className="text-right text-[1.45cqw] tabular-nums">
              <b>{r.now}</b>
              {r.delta !== null && r.delta !== 0 ? (
                <span className={`ml-[0.4cqw] text-[1.15cqw] ${r.delta > 0 ? "text-emerald-600" : "text-rose-600"}`}>
                  {r.delta > 0 ? "▲" : "▼"}
                  {Math.abs(r.delta)}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <table className="sr-only">
        <caption>성과 지표 (0~100)</caption>
        <thead>
          <tr>
            <th>지표</th>
            <th>이번</th>
            <th>지난 면담</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td>{r.now}</td>
              <td>{r.before ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
