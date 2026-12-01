/**
 * CEO 오늘의 업무 지시 — 순수 함수.
 *
 * 아침 브리핑에서 CEO 가 비서실장에게 짧게 말한 지시는
 *  1) 비서실장이 접수하면서 직원별 적용 포인트로 풀어 주고 (directiveAckPrompt)
 *  2) 그날 모든 직원의 업무 지시(instructions)와 아침 회의 업무 배정에 들어간다 (formatDirectivesFor*).
 */

export interface DirectiveTeamNote {
  employee_id: string;
  note: string;
}

export interface DirectiveForPrompt {
  content: string;
  createdAt: string;
  teamNotes: DirectiveTeamNote[];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** jsonb team_notes → 안전한 배열 (형식이 어긋난 항목은 버린다) */
export function parseTeamNotes(json: unknown): DirectiveTeamNote[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const { employee_id, note } = x as Record<string, unknown>;
    return typeof employee_id === "string" && typeof note === "string" && note.trim() ? [{ employee_id, note: note.trim() }] : [];
  });
}

/** "HH:MM" (회사 타임존) — 지시가 여러 개일 때 순서를 보여 주기 위한 표시용 */
function hhmm(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/**
 * 직원 instructions 에 들어갈 블록. employeeId 를 주면 그 직원에게 해당하는 적용 포인트를 함께 넣는다.
 * 지시가 없으면 null.
 */
export function formatDirectivesForEmployee(directives: DirectiveForPrompt[], employeeId: string | null, timeZone: string): string | null {
  if (!directives.length) return null;
  const lines = directives.map((d) => {
    const mine = employeeId ? d.teamNotes.find((n) => n.employee_id === employeeId) : undefined;
    return `- (${hhmm(d.createdAt, timeZone)}) "${clip(d.content.trim(), 500)}"${mine ? `\n  → 나에게 해당: ${clip(mine.note, 200)}` : ""}`;
  });
  return [
    "[오늘 CEO 업무 지시 — 전 직원 공유. 오늘 모든 업무의 우선 기준으로 삼는다]",
    ...lines,
    "(지시가 업무 원칙·안전 규칙과 충돌하면 원칙을 지키고, 결과물에 그 이유를 밝힌다.)",
  ].join("\n");
}

/** 아침 회의(업무 배정) 프롬프트용 — 직원별 적용 포인트까지 모두 보여 준다 */
export function formatDirectivesForMeeting(directives: DirectiveForPrompt[], employeeNames: Map<string, string>, timeZone: string): string {
  if (!directives.length) return "(오늘 CEO 지시 없음)";
  return directives
    .map((d) => {
      const notes = d.teamNotes
        .filter((n) => employeeNames.has(n.employee_id))
        .map((n) => `  · ${employeeNames.get(n.employee_id)}: ${clip(n.note, 160)}`);
      return [`- (${hhmm(d.createdAt, timeZone)}) "${clip(d.content.trim(), 500)}"`, ...notes].join("\n");
    })
    .join("\n");
}

/** 비서실장이 CEO 지시를 접수하며 직원별 적용 포인트로 풀어 주는 프롬프트 */
export function directiveAckPrompt(params: { directive: string; employeesList: string; earlierToday: string[] }): string {
  return [
    `[CEO 오늘의 업무 지시 — 접수 및 전사 공유]
방금 아침 브리핑에서 CEO 가 오늘 업무 지시를 내렸다. 너는 비서실장으로서 지시를 접수하고, 전 직원에게 공유할 적용 포인트를 정리한다.

규칙:
- reply: CEO 에게 하는 접수 답변. 존댓말 구어체 1~3문장. 지시를 어떻게 이해했는지 한 문장으로 확인하고, 오늘 업무 배정에 반영해 전 직원에게 공유하겠다고 말한다. 목록·마크다운 금지.
- notes: 직원 목록의 모든 직원에게 정확히 1개씩. 이 지시가 그 직원의 오늘 업무에 어떻게 적용되는지 한 줄(40자 안팎)로, 그 직원의 역할에 맞는 구체적 행동으로 쓴다.
- 지시와 직접 관련 없는 직원은 "평소 업무를 하되 ○○ 관점을 함께 본다" 처럼 짧게 쓴다.
- 지시에 없는 새 목표·마감·숫자를 지어내지 않는다. 지시가 모호하면 가장 합리적인 해석을 택하고 reply 에서 그 해석을 밝힌다.`,
    `## CEO 지시 (원문)\n${params.directive.trim()}`,
    params.earlierToday.length ? `## 오늘 앞서 내린 지시 (함께 유효)\n${params.earlierToday.map((d) => `- ${clip(d, 300)}`).join("\n")}` : null,
    `## 직원 목록 (employee_index 로 참조)\n${params.employeesList}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
