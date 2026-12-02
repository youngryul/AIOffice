"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCompany } from "@/lib/services/session";
import { buildEmployeeRow } from "@/lib/services/employees";
import { dismissEmployee, firedReasonText, issueWarning } from "@/lib/services/discipline";
import { createAdminClient } from "@/lib/supabase/admin";
import { adjustCondition } from "@/lib/services/condition";
import { CONDITION_DELTAS, CONDITION_RULES } from "@/lib/agents/condition";
import { POSITION_CONFIG, nextPosition } from "@/lib/agents/positions";
import { dateInTz } from "@/lib/time";
import { toJson } from "@/lib/supabase/json";
import { CUSTOM_ROLE_DEPARTMENTS, CUSTOM_ROLE_EMOJIS, parseCustomRoleForm, type CustomRoleDef } from "@/lib/agents/custom-role";
import { POSITIONS, ROLES, type Department, type Position } from "@/lib/types/domain";

export interface ActionState {
  error?: string;
  ok?: boolean;
}

const list = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);

/** 새 역할 · 컬럼을 코드에만 추가하고 DB 마이그레이션을 아직 적용하지 않은 경우 (check 제약 위반 / 컬럼 없음) */
function migrationHint(error: { code?: string } | null): string | null {
  if (error?.code === "23514" || error?.code === "PGRST204") {
    return "이 기능은 DB 업데이트가 필요해요. supabase/migrations 의 최신 마이그레이션을 적용한 뒤 다시 시도하세요.";
  }
  return null;
}

const CustomExtraSchema = z.object({
  department: z.enum(CUSTOM_ROLE_DEPARTMENTS, { message: "부서를 선택하세요." }),
  avatar: z.enum(CUSTOM_ROLE_EMOJIS).catch("🐻"),
});

function parseCustomHire(formData: FormData) {
  const def = parseCustomRoleForm(formData);
  if (!def.ok) return def;
  const extra = CustomExtraSchema.safeParse({ department: formData.get("custom_department"), avatar: formData.get("custom_avatar") });
  if (!extra.success) return { ok: false as const, error: extra.error.issues[0]?.message ?? "부서를 선택하세요." };
  return { ok: true as const, custom: { def: def.def, ...extra.data } };
}

export async function hireEmployee(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, companyId, userId } = await requireCompany();
  const parsed = z
    .object({ role: z.enum(ROLES), name: z.string().trim().max(40).optional(), position: z.enum(POSITIONS).optional() })
    .safeParse({ role: formData.get("role"), name: formData.get("name") || undefined, position: formData.get("position") || undefined });
  if (!parsed.success) return { error: "역할을 선택하세요." };

  let custom: { def: CustomRoleDef; department: Department; avatar: string } | undefined;
  if (parsed.data.role === "custom") {
    const c = parseCustomHire(formData);
    if (!c.ok) return { error: c.error };
    custom = c.custom;
  }

  const { error } = await supabase.from("aio_employees").insert(buildEmployeeRow({ companyId, userId, ...parsed.data, custom }));
  const hint = migrationHint(error);
  if (hint) return { error: hint };
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** 직접 만든 직무의 정의(직무명 · 하는 일 · 결과물 · 웹 검색) · 부서 · 아바타 수정 — 다음 업무부터 적용 */
export async function updateCustomRole(employeeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, companyId } = await requireCompany();
  const c = parseCustomHire(formData);
  if (!c.ok) return { error: c.error };
  const { error } = await supabase
    .from("aio_employees")
    .update({
      custom_role: toJson(c.custom.def),
      department: c.custom.department,
      avatar: c.custom.avatar,
      specialty: c.custom.def.duties.slice(0, 6),
    })
    .eq("id", employeeId)
    .eq("company_id", companyId)
    .eq("role", "custom");
  const hint = migrationHint(error);
  if (hint) return { error: hint };
  if (error) return { error: error.message };
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function fireEmployee(employeeId: string) {
  const { companyId } = await requireCompany();
  await dismissEmployee(createAdminClient(), companyId, employeeId, firedReasonText("ceo"));
  revalidatePath("/", "layout");
  redirect("/employees");
}

/** 재고용: 새로 입사한 것으로 보고 입사일 · 해고 사유 · 유효 경고를 초기화한다 */
export async function rehireEmployee(employeeId: string) {
  const { companyId } = await requireCompany();
  const db = createAdminClient();
  const now = new Date().toISOString();
  const { error } = await db
    .from("aio_employees")
    .update({ is_active: true, fired_at: null, fired_reason: null, hired_at: now })
    .eq("id", employeeId)
    .eq("company_id", companyId);
  // fired_reason 컬럼이 아직 없으면(마이그레이션 전) 예전처럼 복귀만
  if (error?.code === "PGRST204") await db.from("aio_employees").update({ is_active: true, fired_at: null, hired_at: now }).eq("id", employeeId).eq("company_id", companyId);
  await db.from("aio_employee_warnings").update({ revoked_at: now }).eq("company_id", companyId).eq("employee_id", employeeId).is("revoked_at", null);
  // 컨디션도 새로 시작 (컬럼이 없으면 오류만 나고 무시된다)
  await db
    .from("aio_employees")
    .update({ stamina: CONDITION_RULES.staminaDefault, morale: CONDITION_RULES.moraleDefault, leave_until: null, leave_reason: null })
    .eq("id", employeeId)
    .eq("company_id", companyId);
  revalidatePath("/", "layout");
}

export interface WarningActionState extends ActionState {
  /** 경고 누적으로 해고됨 */
  fired?: boolean;
  activeWarnings?: number;
}

/** CEO 경고 — 유효 경고가 3회가 되면 자동 해고 */
export async function warnEmployee(employeeId: string, _prev: WarningActionState, formData: FormData): Promise<WarningActionState> {
  const { companyId } = await requireCompany();
  const reason = z.string().trim().min(2, "경고 사유를 2자 이상 적어 주세요.").max(500).safeParse(formData.get("reason"));
  if (!reason.success) return { error: reason.error.issues[0]?.message };
  const db = createAdminClient();
  const { data: emp } = await db.from("aio_employees").select("is_active").eq("id", employeeId).eq("company_id", companyId).maybeSingle();
  if (!emp?.is_active) return { error: "재직 중인 직원에게만 경고할 수 있어요." };
  try {
    const result = await issueWarning(db, { companyId, employeeId, reason: reason.data, source: "ceo" });
    revalidatePath("/", "layout");
    return { ok: true, ...result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "경고 저장 실패" };
  }
}

/** 경고 철회 */
export async function revokeWarning(employeeId: string, warningId: string) {
  const { companyId } = await requireCompany();
  const db = createAdminClient();
  const { data: revoked } = await db
    .from("aio_employee_warnings")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", warningId)
    .eq("employee_id", employeeId)
    .eq("company_id", companyId)
    .is("revoked_at", null)
    .select("id");
  if (revoked?.length) await adjustCondition(db, companyId, [{ employeeId, delta: CONDITION_DELTAS.warningRevoked }]);
  revalidatePath(`/employees/${employeeId}`);
}

const SettingsSchema = z.object({
  name: z.string().trim().min(1).max(40),
  model: z.string().trim().max(60),
  daily_budget: z.coerce.number().min(0).max(100),
  token_budget: z.coerce.number().int().min(1000).max(128000),
  personality: z.string().trim().max(500),
  system_prompt: z.string().trim().max(4000),
});

export async function updateEmployeeSettings(employeeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, companyId } = await requireCompany();
  const parsed = SettingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "입력값 오류" };
  const d = parsed.data;
  const { error } = await supabase
    .from("aio_employees")
    .update({
      name: d.name,
      model: d.model || null,
      daily_budget: d.daily_budget,
      token_budget: d.token_budget,
      personality: d.personality || null,
      system_prompt: d.system_prompt || null,
      interests: list(formData.get("interests")),
      specialty: list(formData.get("specialty")),
    })
    .eq("id", employeeId)
    .eq("company_id", companyId);
  if (error) return { error: error.message };
  revalidatePath(`/employees/${employeeId}`);
  return { ok: true };
}

/** CEO 직원 평가 (1~5) — 종합 성과에 20% 반영 */
export async function rateEmployee(employeeId: string, rating: number, notes: string) {
  const { supabase, companyId, settings } = await requireCompany();
  const r = Math.min(5, Math.max(1, Math.round(rating)));
  const today = dateInTz(new Date(), settings.timezone);
  await supabase.from("aio_employee_performance").upsert(
    { company_id: companyId, employee_id: employeeId, period_date: today, ceo_rating: r, notes: notes.slice(0, 1000) || null },
    { onConflict: "employee_id,period_date" },
  );
  revalidatePath(`/employees/${employeeId}`);
}

/** 승진: Level / 기본 AI 모델 / Token Budget / 권한(Authority) 이 함께 바뀐다 */
export async function promoteEmployee(employeeId: string) {
  const { supabase, companyId } = await requireCompany();
  const { data: emp } = await supabase.from("aio_employees").select("position, name").eq("id", employeeId).eq("company_id", companyId).single();
  if (!emp) return;
  const next = nextPosition(emp.position as Position);
  if (!next) return;
  const cfg = POSITION_CONFIG[next];
  await supabase
    .from("aio_employees")
    .update({
      position: next,
      level: cfg.level,
      token_budget: cfg.tokenBudget,
      daily_budget: cfg.dailyBudget,
      model: null, // 직급 기본 모델 사용 (상위 모델로 자동 업그레이드)
      promotion_candidate: false,
    })
    .eq("id", employeeId)
    .eq("company_id", companyId);
  await supabase.from("aio_company_memory").insert({
    company_id: companyId,
    category: "past_decisions",
    content: `${emp.name} 을(를) ${cfg.label} 로 승진시킴`,
    source: "ceo",
  });
  await adjustCondition(createAdminClient(), companyId, [{ employeeId, delta: CONDITION_DELTAS.promoted }]);
  revalidatePath("/", "layout");
}
