import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { CONDITION_DELTAS, applyDelta, type Condition, type ConditionDelta } from "@/lib/agents/condition";
import { loadAffinities } from "@/lib/services/relationships";

export interface ConditionChange {
  employeeId: string;
  delta: ConditionDelta;
}

/**
 * 직원 컨디션을 바꾸고 이유를 기록한다. 같은 직원의 변화가 여러 개면 차례로 적용한다.
 * 컨디션 컬럼이 아직 없으면(마이그레이션 전) 아무것도 하지 않고 null.
 * 반환: 바뀐 뒤 컨디션 (employeeId → Condition)
 */
export async function adjustCondition(db: AdminSupabase, companyId: string, changes: ConditionChange[]): Promise<Map<string, Condition> | null> {
  const real = changes.filter((c) => c.delta.stamina !== 0 || c.delta.morale !== 0);
  if (!real.length) return new Map();
  const ids = [...new Set(real.map((c) => c.employeeId))];
  const { data, error } = await db.from("aio_employees").select("id, stamina, morale").eq("company_id", companyId).in("id", ids);
  if (error || !data) return null;

  const now = new Map<string, Condition>(data.map((r) => [r.id, { stamina: r.stamina, morale: r.morale }]));
  const logs: { company_id: string; employee_id: string; stamina_delta: number; morale_delta: number; stamina: number; morale: number; reason: string }[] = [];
  for (const c of real) {
    const before = now.get(c.employeeId);
    if (!before) continue;
    const after = applyDelta(before, c.delta);
    now.set(c.employeeId, after);
    logs.push({
      company_id: companyId,
      employee_id: c.employeeId,
      stamina_delta: after.stamina - before.stamina,
      morale_delta: after.morale - before.morale,
      stamina: after.stamina,
      morale: after.morale,
      reason: c.delta.reason.slice(0, 200),
    });
  }
  await Promise.all([...now.entries()].map(([id, c]) => db.from("aio_employees").update(c).eq("id", id).eq("company_id", companyId)));
  if (logs.length) await db.from("aio_employee_condition_log").insert(logs);
  return now;
}

/** 직원이 회사를 떠났을 때 남은 동료들의 사기 (친했던 동료는 더 크게) */
export async function applyDepartureMorale(db: AdminSupabase, companyId: string, leftId: string, leftName: string) {
  const [{ data: others }, affinities] = await Promise.all([
    db.from("aio_employees").select("id").eq("company_id", companyId).eq("is_active", true).neq("id", leftId),
    loadAffinities(db, companyId),
  ]);
  await adjustCondition(
    db,
    companyId,
    (others ?? []).map((o) => {
      const friend = affinities.of(o.id, leftId) >= 3;
      const base = friend ? CONDITION_DELTAS.friendLeft : CONDITION_DELTAS.colleagueLeft;
      return { employeeId: o.id, delta: { ...base, reason: `${base.reason} (${leftName})` } };
    }),
  );
}
