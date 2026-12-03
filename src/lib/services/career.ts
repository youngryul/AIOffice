import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { CONDITION_DELTAS } from "@/lib/agents/condition";
import { POSITION_CONFIG, nextPosition } from "@/lib/agents/positions";
import { POSITION_TITLES, SALARY_BANDS, formatSalary, promotionCheck, promotionSalary, salaryOf, type PromotionCheck } from "@/lib/agents/career";
import type { Position } from "@/lib/types/domain";
import { isMissingTableError } from "@/lib/services/reviews";
import { adjustCondition } from "./condition";
import { countActiveWarnings } from "./discipline";

const missingColumn = (error: { code?: string } | null) => error?.code === "PGRST204" || error?.code === "42703";

/** 연봉 변경 기록 (테이블이 없으면 조용히 건너뜀) */
export async function recordSalaryChange(
  db: AdminSupabase,
  row: { companyId: string; employeeId: string; position: string; before: number; after: number; kind: "review" | "promotion" | "ceo"; grade?: string | null; reason?: string | null },
) {
  const { error } = await db.from("aio_salary_history").insert({
    company_id: row.companyId,
    employee_id: row.employeeId,
    position: row.position,
    salary_before: row.before,
    salary_after: row.after,
    kind: row.kind,
    grade: row.grade ?? null,
    reason: row.reason?.slice(0, 300) ?? null,
  });
  if (error && !isMissingTableError(error)) throw new Error(`연봉 기록 실패: ${error.message}`);
}

/**
 * 승진: 직급 · Level · 기본 AI 모델 · Token Budget · 권한 · 연봉이 함께 바뀐다.
 * source 'hr' 는 인사팀 승진 제안을 CEO 가 결재한 경우.
 * 반환: 새 직급 (승진할 수 없으면 null)
 */
export async function promoteEmployee(db: AdminSupabase, companyId: string, employeeId: string, source: "ceo" | "hr"): Promise<Position | null> {
  const { data: emp } = await db.from("aio_employees").select("*").eq("id", employeeId).eq("company_id", companyId).maybeSingle();
  if (!emp?.is_active) return null;
  const next = nextPosition(emp.position as Position);
  if (!next) return null;
  const cfg = POSITION_CONFIG[next];
  const before = salaryOf(emp);
  const after = promotionSalary(before, next);
  const base = {
    position: next,
    level: cfg.level,
    token_budget: cfg.tokenBudget,
    daily_budget: cfg.dailyBudget,
    model: null, // 직급 기본 모델 사용 (상위 모델로 자동 업그레이드)
    promotion_candidate: false,
  };
  const { error } = await db
    .from("aio_employees")
    .update({ ...base, salary: after, position_since: new Date().toISOString().slice(0, 10) })
    .eq("id", employeeId)
    .eq("company_id", companyId);
  // 연봉 컬럼이 아직 없으면(마이그레이션 전) 직급만 올린다
  if (missingColumn(error)) await db.from("aio_employees").update(base).eq("id", employeeId).eq("company_id", companyId);
  else if (error) throw new Error(`승진 처리 실패: ${error.message}`);
  else await recordSalaryChange(db, { companyId, employeeId, position: next, before, after, kind: "promotion", reason: `${POSITION_TITLES[next]} 승진` });

  await db.from("aio_company_memory").insert({
    company_id: companyId,
    category: "past_decisions",
    content: `${emp.name} 을(를) ${POSITION_TITLES[next]}(${cfg.label}) 로 승진시킴${source === "hr" ? " — 인사팀 승진 심사 · 면담 후 결재" : ""}${missingColumn(error) ? "" : ` · 연봉 ${formatSalary(before)} → ${formatSalary(after)}`}`,
    source: "ceo",
  });
  await adjustCondition(db, companyId, [{ employeeId, delta: CONDITION_DELTAS.promoted }]);
  return next;
}

/** CEO 가 직접 연봉을 정한다 (현 직급 밴드 안으로 맞춘다) */
export async function setSalary(db: AdminSupabase, companyId: string, employeeId: string, amount: number, reason: string): Promise<number> {
  const { data: emp } = await db.from("aio_employees").select("*").eq("id", employeeId).eq("company_id", companyId).maybeSingle();
  if (!emp) throw new Error("직원을 찾을 수 없어요.");
  const band = SALARY_BANDS[emp.position as Position] ?? SALARY_BANDS.associate;
  const after = Math.round(Math.min(band.max, Math.max(band.min, amount)) / 10) * 10;
  const before = salaryOf(emp);
  if (after === before) return after;
  const { error } = await db.from("aio_employees").update({ salary: after }).eq("id", employeeId).eq("company_id", companyId);
  if (error) throw new Error(missingColumn(error) ? "연봉 기능은 DB 업데이트가 필요해요 (supabase/migrations/20261203000001_career.sql)." : error.message);
  await recordSalaryChange(db, { companyId, employeeId, position: emp.position, before, after, kind: "ceo", reason: reason || "CEO 조정" });
  const delta = after > before ? { stamina: 0, morale: 6, reason: "연봉 인상 (CEO)" } : { stamina: 0, morale: -8, reason: "연봉 삭감 (CEO)" };
  await adjustCondition(db, companyId, [{ employeeId, delta }]);
  return after;
}

/** 정기 평가 연봉 조정안 실행 (결재 승인 시) */
export async function applySalaryAdjustments(
  db: AdminSupabase,
  companyId: string,
  adjustments: { employee_id: string; salary_before: number; salary_after: number; grade: string | null; position: string }[],
) {
  for (const a of adjustments) {
    if (a.salary_after <= a.salary_before) continue;
    const { data: emp } = await db.from("aio_employees").select("id, is_active, position, salary").eq("id", a.employee_id).eq("company_id", companyId).maybeSingle();
    // 평가 이후 퇴사 · 승진했으면 건너뛴다 (승진 연봉이 이미 반영됨)
    if (!emp?.is_active || emp.position !== a.position) continue;
    const before = salaryOf(emp);
    if (a.salary_after <= before) continue;
    await db.from("aio_employees").update({ salary: a.salary_after }).eq("id", a.employee_id).eq("company_id", companyId);
    await recordSalaryChange(db, { companyId, employeeId: a.employee_id, position: a.position, before, after: a.salary_after, kind: "review", grade: a.grade, reason: `정기 평가 ${a.grade ?? ""}등급` });
  }
}

/** 승진 요건 체크리스트에 필요한 숫자를 모아 판정한다 */
export async function loadPromotionCheck(
  db: AdminSupabase,
  companyId: string,
  emp: { id: string; position: string; position_since?: string | null; hired_at: string; performance_score: number; approval_rate: number; accuracy_score: number },
): Promise<PromotionCheck> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ count }, activeWarnings] = await Promise.all([
    db.from("aio_tasks").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("assigned_employee", emp.id).in("status", ["DONE", "APPROVED"]).gte("created_at", since),
    countActiveWarnings(db, companyId, emp.id),
  ]);
  return promotionCheck(emp.position, {
    daysInPosition: (Date.now() - new Date(emp.position_since ?? emp.hired_at).getTime()) / 86_400_000,
    overall: Number(emp.performance_score),
    approvalRate: Number(emp.approval_rate),
    accuracy: Number(emp.accuracy_score),
    completedTasks: count ?? 0,
    activeWarnings,
  });
}
