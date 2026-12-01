import { POSITION_CONFIG } from "@/lib/agents/positions";
import { ROLE_CATALOG } from "@/lib/agents/roles";
import { parseCustomRole } from "@/lib/agents/custom-role";
import type { Position, RoleKey } from "@/lib/types/domain";
import type { ToolName } from "./types";

/**
 * 직원이 실제로 사용할 수 있는 Tool = 역할이 필요로 하는 Tool ∩ 직급이 허용하는 Tool.
 * 모든 Agent 가 모든 Tool 을 가지지 않는다.
 * 직무 정의에서 켠 Tool(extra)도 직급이 허용해야 쓴다.
 * extra: 직접 만든 직무에서 CEO 가 켠 웹 검색 등
 */
export function resolveTools(role: RoleKey, position: Position, extra: ToolName[] = []): ToolName[] {
  const allowed = new Set(POSITION_CONFIG[position].tools);
  return [...new Set([...ROLE_CATALOG[role].tools, ...extra])].filter((t) => allowed.has(t));
}

/** 직원 행 기준 Tool (직접 만든 직무의 웹 검색 설정 포함) */
export function resolveEmployeeTools(e: { role: string; position: string; custom_role?: unknown }): ToolName[] {
  const extra: ToolName[] = e.role === "custom" && parseCustomRole(e.custom_role)?.web_search ? ["webSearch"] : [];
  return resolveTools(e.role as RoleKey, e.position as Position, extra);
}

export function canUse(tools: ToolName[], tool: ToolName): boolean {
  return tools.includes(tool);
}
