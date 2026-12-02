/**
 * 직원 컨디션 — 체력(stamina) · 사기(morale), 0 ~ 100 (순수 함수 · 규칙).
 *
 *  - 체력: 야근 · 회식으로 줄고, 정시 퇴근 · 연차 · 워크숍으로 회복한다. 바닥나면 다음 날 번아웃 연차.
 *  - 사기: 경고 · 반려 · 동료 해고 · 어색한 사담으로 줄고, 승인 · 승진 · 즐거운 사담 · 행사로 오른다.
 *    바닥나면 스스로 퇴사한다.
 *  - 컨디션은 업무 지시(System Instructions)와 아침 회의 업무 배정에 반영된다.
 */

export const CONDITION_RULES = {
  staminaDefault: 80,
  moraleDefault: 70,
  /** 하루 마무리 때 체력이 이 이하이면 다음 날 번아웃 연차 */
  burnoutStamina: 20,
  /** 하루 마무리 때 사기가 이 이하이면 스스로 퇴사 */
  resignMorale: 10,
  /** 인사 보고서 · 화면에서 '위험' 으로 보는 기준 */
  riskStamina: 35,
  riskMorale: 30,
} as const;

/** 컨디션이 바뀌는 일과 변화량 */
export const CONDITION_DELTAS = {
  overtime: { stamina: -15, morale: -2, reason: "야근" },
  onTime: { stamina: 6, morale: 0, reason: "정시 퇴근" },
  leaveDay: { stamina: 40, morale: 8, reason: "연차로 푹 쉼" },
  warning: { stamina: 0, morale: -15, reason: "CEO 경고" },
  warningRevoked: { stamina: 0, morale: 8, reason: "경고 철회" },
  approved: { stamina: 0, morale: 5, reason: "결재 승인" },
  rejected: { stamina: 0, morale: -5, reason: "결재 반려" },
  promoted: { stamina: 0, morale: 15, reason: "승진" },
  colleagueLeft: { stamina: 0, morale: -3, reason: "동료 퇴사" },
  friendLeft: { stamina: 0, morale: -8, reason: "친한 동료 퇴사" },
  talkGood: { stamina: 0, morale: 3, reason: "즐거운 점심 수다" },
  talkAwkward: { stamina: 0, morale: -3, reason: "어색한 점심" },
} as const satisfies Record<string, ConditionDelta>;

export interface ConditionDelta {
  stamina: number;
  morale: number;
  reason: string;
}

export interface Condition {
  stamina: number;
  morale: number;
}

export function clampStat(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function applyDelta(c: Condition, d: Pick<ConditionDelta, "stamina" | "morale">): Condition {
  return { stamina: clampStat(c.stamina + d.stamina), morale: clampStat(c.morale + d.morale) };
}

export function staminaLabel(n: number): { emoji: string; label: string } {
  if (n >= 70) return { emoji: "🔋", label: "쌩쌩함" };
  if (n >= 40) return { emoji: "🔋", label: "보통" };
  if (n > CONDITION_RULES.burnoutStamina) return { emoji: "🪫", label: "지침" };
  return { emoji: "🪫", label: "번아웃 직전" };
}

export function moraleLabel(n: number): { emoji: string; label: string } {
  if (n >= 70) return { emoji: "😊", label: "의욕 넘침" };
  if (n >= 40) return { emoji: "🙂", label: "보통" };
  if (n > CONDITION_RULES.resignMorale) return { emoji: "😞", label: "의욕 저하" };
  return { emoji: "😫", label: "퇴사 고민 중" };
}

/** 업무 지시에 넣을 컨디션 한 줄 (보통이면 null) */
export function conditionPrompt(c: Partial<Condition>): string | null {
  const notes: string[] = [];
  if (c.stamina !== undefined && c.stamina < 40) notes.push("많이 지쳐 있다. 오늘 꼭 필요한 일 위주로 하고, 무리한 야근은 피하려 한다");
  if (c.morale !== undefined && c.morale < 40) notes.push("요즘 의욕이 떨어져 있다. 말투에 조금 드러날 수 있다");
  if (c.morale !== undefined && c.morale >= 80) notes.push("요즘 일할 맛이 나서 의욕이 넘친다");
  if (!notes.length) return null;
  return `[오늘 컨디션] ${notes.join(" / ")} (단, 결과물의 정확성 · 품질 기준은 그대로 지킨다)`;
}

/** 아침 회의 직원 목록에 붙일 컨디션 메모 (보통이면 빈 문자열) */
export function conditionMemo(c: Condition): string {
  if (c.stamina <= CONDITION_RULES.riskStamina) return ` · 🪫 체력 ${c.stamina} (지쳐 있음 — 가벼운 업무 권장)`;
  if (c.morale <= CONDITION_RULES.riskMorale) return ` · 😞 사기 ${c.morale} (의욕 저하 — 잘할 수 있는 업무 권장)`;
  return "";
}

/** 하루 마무리 판정: 번아웃 연차 / 자진 퇴사 / 없음 (퇴사가 먼저) */
export function endOfDayVerdict(c: Condition): "resign" | "burnout" | null {
  if (c.morale <= CONDITION_RULES.resignMorale) return "resign";
  if (c.stamina <= CONDITION_RULES.burnoutStamina) return "burnout";
  return null;
}

/** 오늘(YYYY-MM-DD) 연차 중인가 */
export function isOnLeave(leaveUntil: string | null | undefined, today: string): boolean {
  return Boolean(leaveUntil && leaveUntil >= today);
}

/** YYYY-MM-DD + n 일 */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface HrRisk {
  employee_id: string;
  name: string;
  kind: "burnout" | "resign" | "overwork" | "conflict";
  detail: string;
}

/**
 * 숫자로 보는 인사 위험 (AI 없이). 인사 보고서 · 인사팀 화면이 함께 쓴다.
 *  - 체력 · 사기가 기준 이하
 *  - 최근 7일 야근 3회 이상
 *  - 친밀도 -5 이하인 쌍
 */
export function findHrRisks(params: {
  employees: { id: string; name: string; stamina: number; morale: number; overtimes7d: number }[];
  conflicts: { a: string; b: string; affinity: number }[];
}): HrRisk[] {
  const risks: HrRisk[] = [];
  const nameOf = new Map(params.employees.map((e) => [e.id, e.name]));
  for (const e of params.employees) {
    if (e.morale <= CONDITION_RULES.riskMorale) risks.push({ employee_id: e.id, name: e.name, kind: "resign", detail: `사기 ${e.morale} — 퇴사 위험` });
    if (e.stamina <= CONDITION_RULES.riskStamina) risks.push({ employee_id: e.id, name: e.name, kind: "burnout", detail: `체력 ${e.stamina} — 번아웃 위험` });
    if (e.overtimes7d >= 3) risks.push({ employee_id: e.id, name: e.name, kind: "overwork", detail: `최근 7일 야근 ${e.overtimes7d}회 — 업무 쏠림` });
  }
  for (const c of params.conflicts) {
    if (c.affinity > -5) continue;
    const [a, b] = [nameOf.get(c.a), nameOf.get(c.b)];
    if (a && b) risks.push({ employee_id: c.a, name: a, kind: "conflict", detail: `${a} ↔ ${b} 친밀도 ${c.affinity} — 관계 갈등` });
  }
  return risks;
}

export const HR_RISK_META: Record<HrRisk["kind"], { emoji: string; label: string }> = {
  burnout: { emoji: "🪫", label: "번아웃 위험" },
  resign: { emoji: "😫", label: "퇴사 위험" },
  overwork: { emoji: "🌙", label: "업무 쏠림" },
  conflict: { emoji: "⚡", label: "관계 갈등" },
};

export function parseHrRisks(json: unknown): HrRisk[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((x) => {
    const o = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
    if (!o || typeof o.name !== "string" || typeof o.detail !== "string" || !(typeof o.kind === "string" && o.kind in HR_RISK_META)) return [];
    return [{ employee_id: typeof o.employee_id === "string" ? o.employee_id : "", name: o.name, kind: o.kind as HrRisk["kind"], detail: o.detail }];
  });
}

/** date 다음 근무일 (workdays: 0=일 ~ 6=토). 근무일 설정이 비어 있으면 다음 날 */
export function nextWorkday(date: string, workdays: number[]): string {
  for (let n = 1; n <= 7; n++) {
    const d = addDays(date, n);
    if (!workdays.length || workdays.includes(new Date(`${d}T12:00:00Z`).getUTCDay())) return d;
  }
  return addDays(date, 1);
}
