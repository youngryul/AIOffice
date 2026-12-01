import "server-only";
import type { TablesInsert } from "@/lib/supabase/database.types";
import { toJson } from "@/lib/supabase/json";
import { POSITION_CONFIG } from "@/lib/agents/positions";
import { ROLE_CATALOG } from "@/lib/agents/roles";
import type { CustomRoleDef } from "@/lib/agents/custom-role";
import type { Department, Position, RoleKey } from "@/lib/types/domain";

/** 직접 만든 직무의 기본 이름 후보 (이름을 비워 두면 여기서 고른다) */
const CUSTOM_DEFAULT_NAMES = ["한도윤", "문서아", "배지환", "신예나", "권태오", "남궁솔", "유하람", "조은재"];

/** 역할 카탈로그 + 직급 설정으로 신규 직원 행을 만든다 */
export function buildEmployeeRow(params: {
  companyId: string;
  userId: string;
  role: RoleKey;
  name?: string;
  position?: Position;
  interests?: string[];
  /** role = 'custom' 일 때: CEO 가 정의한 직무 + 부서 + 아바타 */
  custom?: { def: CustomRoleDef; department: Department; avatar: string };
}): TablesInsert<"aio_employees"> {
  const role = ROLE_CATALOG[params.role];
  const position = params.position ?? role.defaultPosition;
  const config = POSITION_CONFIG[position];
  const custom = params.role === "custom" ? params.custom : undefined;
  const defaultName = custom ? CUSTOM_DEFAULT_NAMES[Math.floor(Math.random() * CUSTOM_DEFAULT_NAMES.length)] : role.defaultName;
  return {
    company_id: params.companyId,
    user_id: params.userId,
    name: params.name?.trim() || defaultName,
    avatar: custom?.avatar ?? role.avatar,
    department: custom?.department ?? role.department,
    position,
    level: config.level,
    role: role.key,
    // 기본 역할은 컬럼을 아예 보내지 않는다 — 마이그레이션 전 DB 에서도 기존 채용이 그대로 되도록
    ...(custom ? { custom_role: toJson(custom.def) } : {}),
    specialty: custom ? custom.def.duties.slice(0, 6) : role.specialty,
    interests: params.interests ?? [],
    personality: role.personality,
    status: "offline",
    model: null,
    token_budget: config.tokenBudget,
    daily_budget: config.dailyBudget,
  };
}
