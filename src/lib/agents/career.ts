/**
 * 직급 · 연봉 · 승진 제도 (순수 함수 — 단위 테스트 대상).
 *
 *  - 직급마다 연봉 밴드(최소 · 입사 · 최대, 단위 만원/년)가 있다.
 *  - 인사팀이 REVIEW_CYCLE_DAYS 마다 정기 평가를 한다: 종합 성과 → 등급(S~D) → 인상률.
 *    유효 경고 1회마다 등급이 한 단계 내려간다. 인상 후 연봉은 밴드 최대를 넘지 않는다.
 *  - 승진은 직급별 요건표(PROMOTION_POLICY)를 모두 채우면 '승진 대상' → 인사팀 면담 → CEO 결재.
 *    승진하면 다음 직급 밴드의 입사 연봉 이상으로 오른다.
 */
import type { Position } from "@/lib/types/domain";
import { POSITION_CONFIG, nextPosition } from "./positions";

/** 직급 한글 호칭 */
export const POSITION_TITLES: Record<Position, string> = {
  intern: "인턴",
  associate: "사원",
  senior: "대리",
  manager: "과장",
  director: "부장",
  executive: "이사",
};

/** "대리 (Lv.3)" */
export function positionTitle(position: string): string {
  const p = position as Position;
  return POSITION_TITLES[p] ? `${POSITION_TITLES[p]} (Lv.${POSITION_CONFIG[p].level})` : position;
}

export interface SalaryBand {
  min: number;
  start: number;
  max: number;
}

/** 연봉 밴드 (만원/년) */
export const SALARY_BANDS: Record<Position, SalaryBand> = {
  intern: { min: 2400, start: 2600, max: 3000 },
  associate: { min: 3200, start: 3600, max: 4400 },
  senior: { min: 4200, start: 4600, max: 5800 },
  manager: { min: 5500, start: 6000, max: 7500 },
  director: { min: 7200, start: 7800, max: 9800 },
  executive: { min: 9500, start: 10500, max: 14000 },
};

/** 연봉 컬럼이 비어 있으면(마이그레이션 직후 · 신규 채용) 직급 입사 연봉 */
export function salaryOf(e: { salary?: number | null; position: string }): number {
  if (typeof e.salary === "number" && e.salary > 0) return e.salary;
  return SALARY_BANDS[e.position as Position]?.start ?? SALARY_BANDS.associate.start;
}

/** 밴드 안 위치 0~100 (최소 = 0, 최대 = 100) */
export function bandPosition(salary: number, position: string): number {
  const b = SALARY_BANDS[position as Position];
  if (!b) return 0;
  return Math.max(0, Math.min(100, Math.round(((salary - b.min) / (b.max - b.min)) * 100)));
}

/** "4,600만원" */
export function formatSalary(manwon: number): string {
  return `${Math.round(manwon).toLocaleString("ko-KR")}만원`;
}

const round10 = (n: number) => Math.round(n / 10) * 10;

// ---------------------------------------------------------------------------
// 정기 평가
// ---------------------------------------------------------------------------

/** 정기 평가 주기 (일) */
export const REVIEW_CYCLE_DAYS = 14;
/** 평가를 받으려면: 입사(또는 재고용) 후 일수 · 끝낸 업무 수 */
export const REVIEW_ELIGIBILITY = { minTenureDays: 7, minFinishedTasks: 3 } as const;

export type Grade = "S" | "A" | "B" | "C" | "D";

export const GRADE_TABLE: { grade: Grade; minOverall: number; raise: number; morale: number; label: string }[] = [
  { grade: "S", minOverall: 90, raise: 0.1, morale: 10, label: "탁월" },
  { grade: "A", minOverall: 80, raise: 0.07, morale: 6, label: "우수" },
  { grade: "B", minOverall: 65, raise: 0.04, morale: 2, label: "기대 충족" },
  { grade: "C", minOverall: 45, raise: 0.01, morale: -2, label: "개선 필요" },
  { grade: "D", minOverall: 0, raise: 0, morale: -6, label: "미흡" },
];

export const gradeInfo = (g: Grade) => GRADE_TABLE.find((r) => r.grade === g)!;

/** 종합 성과 → 등급. 유효 경고 1회마다 한 단계 내려간다 */
export function gradeFor(overall: number, activeWarnings = 0): Grade {
  const idx = GRADE_TABLE.findIndex((r) => overall >= r.minOverall);
  const lowered = Math.min(GRADE_TABLE.length - 1, (idx < 0 ? GRADE_TABLE.length - 1 : idx) + Math.max(0, activeWarnings));
  return GRADE_TABLE[lowered].grade;
}

/** 등급에 따른 새 연봉 (10만원 단위, 밴드 최대를 넘지 않음, 깎이지는 않음) */
export function raisedSalary(salary: number, position: string, grade: Grade): { salary: number; capped: boolean } {
  const band = SALARY_BANDS[position as Position] ?? SALARY_BANDS.associate;
  const target = round10(salary * (1 + gradeInfo(grade).raise));
  if (target > band.max) return { salary: Math.max(salary, band.max), capped: true };
  return { salary: Math.max(salary, target), capped: false };
}

export interface EvaluationInput {
  id: string;
  name: string;
  position: string;
  salary: number;
  overall: number;
  activeWarnings: number;
  finishedTasks: number;
  tenureDays: number;
}

export interface EvaluationResult {
  employee_id: string;
  name: string;
  position: string;
  /** null 이면 평가 유예 (데이터 부족) */
  grade: Grade | null;
  overall: number;
  salary_before: number;
  salary_after: number;
  capped: boolean;
  note: string;
}

/** 정기 평가 (순수): 평가 대상이면 등급 · 인상안, 아니면 유예 */
export function evaluateEmployees(list: EvaluationInput[]): EvaluationResult[] {
  return list.map((e) => {
    const base = { employee_id: e.id, name: e.name, position: e.position, overall: Math.round(e.overall), salary_before: e.salary };
    if (e.tenureDays < REVIEW_ELIGIBILITY.minTenureDays || e.finishedTasks < REVIEW_ELIGIBILITY.minFinishedTasks) {
      return { ...base, grade: null, salary_after: e.salary, capped: false, note: `평가 유예 (근속 ${Math.floor(e.tenureDays)}일 · 끝낸 업무 ${e.finishedTasks}건)` };
    }
    const grade = gradeFor(e.overall, e.activeWarnings);
    const r = raisedSalary(e.salary, e.position, grade);
    const notes = [`${grade} · ${gradeInfo(grade).label}`];
    if (e.activeWarnings) notes.push(`경고 ${e.activeWarnings}회로 ${e.activeWarnings}단계 하향`);
    if (r.capped) notes.push("밴드 상한 도달 — 승진해야 더 오를 수 있음");
    return { ...base, grade, salary_after: r.salary, capped: r.capped, note: notes.join(" · ") };
  });
}

// ---------------------------------------------------------------------------
// 승진 제도
// ---------------------------------------------------------------------------

export interface PromotionRequirement {
  /** 현 직급에서 지낸 최소 일수 */
  minDaysInPosition: number;
  minOverall: number;
  minApprovalRate: number;
  minAccuracy: number;
  /** 최근 30일 완료 업무 */
  minCompletedTasks: number;
  /** 유효 경고 허용 수 */
  maxWarnings: number;
}

/** 현 직급 → 다음 직급 승진 요건 (이사는 최고 직급) */
export const PROMOTION_POLICY: Partial<Record<Position, PromotionRequirement>> = {
  intern: { minDaysInPosition: 7, minOverall: 65, minApprovalRate: 50, minAccuracy: 60, minCompletedTasks: 3, maxWarnings: 0 },
  associate: { minDaysInPosition: 14, minOverall: 70, minApprovalRate: 55, minAccuracy: 65, minCompletedTasks: 5, maxWarnings: 0 },
  senior: { minDaysInPosition: 21, minOverall: 75, minApprovalRate: 60, minAccuracy: 70, minCompletedTasks: 8, maxWarnings: 0 },
  manager: { minDaysInPosition: 30, minOverall: 80, minApprovalRate: 65, minAccuracy: 75, minCompletedTasks: 12, maxWarnings: 0 },
  director: { minDaysInPosition: 45, minOverall: 85, minApprovalRate: 70, minAccuracy: 80, minCompletedTasks: 15, maxWarnings: 0 },
};

export interface PromotionStats {
  daysInPosition: number;
  overall: number;
  approvalRate: number;
  accuracy: number;
  completedTasks: number;
  activeWarnings: number;
}

export interface PromotionCriterion {
  key: keyof PromotionRequirement;
  label: string;
  current: number;
  required: number;
  ok: boolean;
}

export interface PromotionCheck {
  next: Position | null;
  criteria: PromotionCriterion[];
  eligible: boolean;
}

/** 승진 요건 체크리스트 */
export function promotionCheck(position: string, s: PromotionStats): PromotionCheck {
  const p = position as Position;
  const req = PROMOTION_POLICY[p];
  const next = POSITION_CONFIG[p] ? nextPosition(p) : null;
  if (!req || !next) return { next: null, criteria: [], eligible: false };
  const r = Math.round;
  const criteria: PromotionCriterion[] = [
    { key: "minDaysInPosition", label: "현 직급 근속", current: Math.floor(s.daysInPosition), required: req.minDaysInPosition, ok: s.daysInPosition >= req.minDaysInPosition },
    { key: "minOverall", label: "종합 성과", current: r(s.overall), required: req.minOverall, ok: s.overall >= req.minOverall },
    { key: "minApprovalRate", label: "CEO 승인율", current: r(s.approvalRate), required: req.minApprovalRate, ok: s.approvalRate >= req.minApprovalRate },
    { key: "minAccuracy", label: "정확도", current: r(s.accuracy), required: req.minAccuracy, ok: s.accuracy >= req.minAccuracy },
    { key: "minCompletedTasks", label: "완료 업무(30일)", current: s.completedTasks, required: req.minCompletedTasks, ok: s.completedTasks >= req.minCompletedTasks },
    { key: "maxWarnings", label: "유효 경고", current: s.activeWarnings, required: req.maxWarnings, ok: s.activeWarnings <= req.maxWarnings },
  ];
  return { next, criteria, eligible: criteria.every((c) => c.ok) };
}

/** 체크리스트 한 줄 표기: "종합 성과 72 / 75+" */
export function criterionText(c: PromotionCriterion): string {
  const unit = c.key === "minDaysInPosition" ? "일" : c.key === "minCompletedTasks" ? "건" : c.key === "maxWarnings" ? "회" : "";
  const req = c.key === "maxWarnings" ? `${c.required}${unit} 이하` : `${c.required}${unit}+`;
  return `${c.label} ${c.current}${unit} / ${req}`;
}

/** 승진 시 새 연봉: 8% 인상과 다음 직급 입사 연봉 중 큰 값 (다음 밴드 최대 이하) */
export function promotionSalary(salary: number, next: Position): number {
  const band = SALARY_BANDS[next];
  return Math.min(band.max, Math.max(band.start, round10(salary * 1.08)));
}

/** iso 날짜 이후 지난 일수 (소수) */
export function daysSince(iso: string, now = Date.now()): number {
  return (now - new Date(iso).getTime()) / 86_400_000;
}

/** 월 인건비 (만원) */
export function monthlyPayroll(salaries: number[]): number {
  return Math.round(salaries.reduce((s, n) => s + n, 0) / 12);
}
