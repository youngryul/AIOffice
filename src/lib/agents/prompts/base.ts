import { POSITION_CONFIG } from "@/lib/agents/positions";
import { ROLE_CATALOG } from "@/lib/agents/roles";
import { customRolePrompt, parseCustomRole } from "@/lib/agents/custom-role";
import type { Position, RoleKey } from "@/lib/types/domain";
import { ROLE_PROMPTS } from "./roles";
import { SAFETY_RULES } from "./safety";
import { conditionPrompt } from "../condition";

export interface PromptEmployee {
  name: string;
  role: RoleKey;
  position: Position;
  personality: string | null;
  specialty: string[];
  interests: string[];
  system_prompt: string | null;
  /** 주간 성과 면담에서 CEO 와 합의한 개선 지침 */
  growth_focus?: string | null;
  /** role = 'custom' 일 때 CEO 가 정의한 직무 (aio_employees.custom_role) */
  custom_role?: unknown;
  /** 체력 · 사기 (0~100, 컨디션 컬럼이 없으면 undefined) */
  stamina?: number;
  morale?: number;
}

/** [역할] 블록 — 직접 만든 직무면 CEO 의 직무 정의 + 공통 규칙 */
function roleBlock(employee: PromptEmployee): string {
  const custom = employee.role === "custom" ? parseCustomRole(employee.custom_role) : null;
  if (custom) return `[역할] ${custom.title}\n${customRolePrompt(custom)}\n${ROLE_PROMPTS.custom.trim()}`;
  return `[역할] ${ROLE_CATALOG[employee.role].title}\n${ROLE_PROMPTS[employee.role].trim()}`;
}

/** 그날그날 바뀌는 지시 (직원 행이 아니라 회사 단위) */
export interface DailyInstructions {
  /** 아침 브리핑에서 CEO 가 전 직원에게 공유한 오늘의 지시 (formatDirectivesForEmployee) */
  ceoDirective?: string | null;
}

/**
 * System Instructions = 공통 규칙 + Role Prompt + 직급/권한 + 성격 + 면담 지침 + 오늘의 CEO 지시 + CEO 가 설정한 추가 지시.
 */
export function buildInstructions(employee: PromptEmployee, today: string, daily: DailyInstructions = {}): string {
  const position = POSITION_CONFIG[employee.position];
  return [
    `너는 "AI Office" 라는 회사에서 일하는 AI 직원 ${employee.name} 이다. 오늘 날짜는 ${today} 이다.`,
    "이 회사는 실제 회사처럼 조사 → 분석 → 검토 → 회의 → 보고 → CEO 결재 프로세스로 일한다.",
    "모든 답변은 한국어로 작성한다 (고유명사·제품명은 원문 표기).",
    SAFETY_RULES,
    roleBlock(employee),
    `[직급] ${position.label} (Level ${position.level}) — 권한: ${position.permissions.join(", ")}`,
    employee.specialty.length ? `[전문 분야] ${employee.specialty.join(", ")}` : null,
    employee.interests.length ? `[CEO 가 지정한 관심 분야] ${employee.interests.join(", ")}` : null,
    employee.personality ? `[업무 성향] ${employee.personality} (단, 캐릭터성보다 업무 정확성이 우선이다)` : null,
    conditionPrompt({ stamina: employee.stamina, morale: employee.morale }),
    employee.growth_focus ? `[주간 성과 면담에서 CEO 와 합의한 개선 지침 — 이번 주 모든 업무에 반영한다]\n${employee.growth_focus}` : null,
    daily.ceoDirective ?? null,
    employee.system_prompt ? `[CEO 추가 지시]\n${employee.system_prompt}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface ContextSections {
  company?: string;
  /** CEO 가 이 직원에게 보낸 최근 메시지 (요청한 CEO 할 일 완료/보류 알림 등). include 와 무관하게 항상 들어간다 */
  ceoMessages?: string;
  /** 오늘 내가 참여한 직원 톡방의 결론 · 내가 하기로 한 일. include 와 무관하게 항상 들어간다 */
  teamChats?: string;
  ceoPreferences?: string;
  memory?: string;
  projects?: string;
  trends?: string;
  records?: string;
  previousOutput?: string;
}

const SECTION_TITLES: Record<keyof ContextSections, string> = {
  company: "Company",
  ceoMessages: "Messages From CEO (나에게 온 CEO 메시지)",
  teamChats: "Team Chats Today (오늘 직원 톡방에서 정한 것 — 업무에 반영)",
  ceoPreferences: "CEO Preferences",
  memory: "Relevant Memory",
  projects: "Relevant Projects",
  trends: "Recent Trends",
  records: "Company Records",
  previousOutput: "Previous Employee Output",
};

/** Input = Context 블록 + Task Prompt */
export function buildInput(context: ContextSections, taskPrompt: string): string {
  const blocks = (Object.keys(SECTION_TITLES) as (keyof ContextSections)[])
    .filter((k) => context[k])
    .map((k) => `## ${SECTION_TITLES[k]}\n${context[k]}`);
  return [...blocks, `## Current Task\n${taskPrompt.trim()}`].join("\n\n");
}
