import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { FIRING_RULES, firingCause, type FiringCause } from "@/lib/agents/scoring";
import { isMissingTableError } from "@/lib/services/reviews";
import { CONDITION_DELTAS } from "@/lib/agents/condition";
import { adjustCondition, applyDepartureMorale } from "@/lib/services/condition";

/** 해고 사유 문구 (aio_employees.fired_reason 에 저장) */
export function firedReasonText(cause: FiringCause | "ceo", detail?: { overall?: number }): string {
  switch (cause) {
    case "warnings":
      return `경고 ${FIRING_RULES.maxWarnings}회 누적`;
    case "low_score":
      return `성과 미달 (종합 ${Math.round(detail?.overall ?? 0)}점 < ${FIRING_RULES.minOverall}점)`;
    case "ceo":
      return "CEO 결정";
  }
}

/** 유효 경고 수 (철회되지 않은 경고). 테이블이 없으면(마이그레이션 전) 0 */
export async function countActiveWarnings(db: AdminSupabase, companyId: string, employeeId: string): Promise<number> {
  const { count, error } = await db
    .from("aio_employee_warnings")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .eq("employee_id", employeeId)
    .is("revoked_at", null);
  if (isMissingTableError(error)) return 0;
  return count ?? 0;
}

/**
 * 직원을 해고 처리한다: 비활성 · 퇴근 상태 · 해고 사유 기록 + 회사 기억에 결정 남기기.
 * 이미 퇴사한 직원이면 아무것도 하지 않고 false.
 */
export async function dismissEmployee(db: AdminSupabase, companyId: string, employeeId: string, reason: string, opts: { resigned?: boolean } = {}): Promise<boolean> {
  const { data: emp } = await db.from("aio_employees").select("name, is_active").eq("id", employeeId).eq("company_id", companyId).maybeSingle();
  if (!emp?.is_active) return false;

  const base = { is_active: false, fired_at: new Date().toISOString(), status: "offline", current_task_id: null };
  const { error } = await db.from("aio_employees").update({ ...base, fired_reason: reason }).eq("id", employeeId).eq("company_id", companyId);
  // fired_reason 컬럼이 아직 없으면(마이그레이션 전) 사유 없이 해고만 처리
  if (error?.code === "PGRST204") await db.from("aio_employees").update(base).eq("id", employeeId).eq("company_id", companyId);
  else if (error) throw new Error(`해고 처리 실패: ${error.message}`);

  await db.from("aio_company_memory").insert({
    company_id: companyId,
    category: "past_decisions",
    content: opts.resigned ? `${emp.name} 이(가) 스스로 퇴사함 — ${reason}` : `${emp.name} 을(를) 해고함 — ${reason}`,
    source: "ceo",
  });
  await applyDepartureMorale(db, companyId, employeeId, emp.name);
  return true;
}

/**
 * 경고를 준다. 유효 경고가 FIRING_RULES.maxWarnings 회에 닿으면 즉시 해고한다.
 * 반환: 경고 후 유효 경고 수와 해고 여부
 */
export async function issueWarning(
  db: AdminSupabase,
  params: { companyId: string; employeeId: string; reason: string; source: "ceo" | "system" },
): Promise<{ activeWarnings: number; fired: boolean }> {
  const { companyId, employeeId } = params;
  const { error } = await db.from("aio_employee_warnings").insert({
    company_id: companyId,
    employee_id: employeeId,
    reason: params.reason.trim().slice(0, 500),
    source: params.source,
  });
  if (error) throw new Error(isMissingTableError(error) ? "경고 기능은 DB 업데이트가 필요해요. 최신 마이그레이션을 적용하세요." : error.message);

  const activeWarnings = await countActiveWarnings(db, companyId, employeeId);
  const cause = firingCause({ activeWarnings });
  const fired = cause ? await dismissEmployee(db, companyId, employeeId, firedReasonText(cause)) : false;
  if (!fired) await adjustCondition(db, companyId, [{ employeeId, delta: CONDITION_DELTAS.warning }]);
  return { activeWarnings, fired };
}

/**
 * 성과 재계산 직후 호출: 종합 성과가 지나치게 낮거나 경고가 쌓였으면 해고한다.
 * 반환: 해고했으면 그 사유, 아니면 null
 */
export async function enforceFiringRules(
  db: AdminSupabase,
  params: { companyId: string; employeeId: string; overall: number; finishedTasks: number; hiredAt: string },
): Promise<string | null> {
  const activeWarnings = await countActiveWarnings(db, params.companyId, params.employeeId);
  const tenureDays = (Date.now() - new Date(params.hiredAt).getTime()) / 86_400_000;
  const cause = firingCause({ activeWarnings, overall: params.overall, finishedTasks: params.finishedTasks, tenureDays });
  if (!cause) return null;
  const reason = firedReasonText(cause, { overall: params.overall });
  return (await dismissEmployee(db, params.companyId, params.employeeId, reason)) ? reason : null;
}
