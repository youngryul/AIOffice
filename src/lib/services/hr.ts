import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { EVENT_CATALOG, type EventKind } from "@/lib/agents/prompts/company-event";
import { nextWorkday } from "@/lib/agents/condition";
import { isSupportRole } from "@/lib/agents/roles";
import { dateInTz } from "@/lib/time";
import { adjustCondition } from "./condition";
import { applySalaryAdjustments, promoteEmployee } from "./career";

/** 연봉 조정 제안 payload → 조정 목록 */
function parseAdjustments(payload: unknown) {
  const list = payload && typeof payload === "object" ? (payload as { adjustments?: unknown }).adjustments : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a) => {
    const o = a && typeof a === "object" ? (a as Record<string, unknown>) : null;
    if (!o || typeof o.employee_id !== "string") return [];
    return [{ employee_id: o.employee_id, position: String(o.position ?? ""), grade: typeof o.grade === "string" ? o.grade : null, salary_before: Number(o.salary_before ?? 0), salary_after: Number(o.salary_after ?? 0) }];
  });
}

/** 회사 시간대 기준 오늘 · 다음 근무일 */
export async function companyDates(db: AdminSupabase, companyId: string): Promise<{ today: string; nextWorkday: string }> {
  const { data } = await db.from("aio_company_settings").select("timezone, workdays").eq("company_id", companyId).maybeSingle();
  const today = dateInTz(new Date(), data?.timezone ?? "Asia/Seoul");
  return { today, nextWorkday: nextWorkday(today, data?.workdays ?? []) };
}

/** 성과 1위 직원 (지원 직무 제외) — MVP 주인공 */
export async function pickMvp(db: AdminSupabase, companyId: string): Promise<{ id: string; name: string } | null> {
  const { data } = await db
    .from("aio_employees")
    .select("id, name, role, performance_score")
    .eq("company_id", companyId)
    .eq("is_active", true)
    .order("performance_score", { ascending: false })
    .limit(10);
  const top = (data ?? []).find((e) => !isSupportRole(e.role));
  return top ? { id: top.id, name: top.name } : null;
}

/**
 * 행사를 잡는다. 복지 포인트를 쓴다.
 *  - mode 'strict' (CEO 가 화면에서 직접): 포인트가 모자라면 오류
 *  - mode 'approved' (CEO 가 인사팀 제안을 결재): 모자라면 남은 포인트까지만 쓰고 연다 (CEO 예외 승인)
 */
export async function scheduleEvent(
  db: AdminSupabase,
  params: { companyId: string; kind: EventKind; date: string; createdBy: "ceo" | "hr" | "system"; mode: "strict" | "approved"; title?: string },
): Promise<{ id: string; title: string }> {
  const def = EVENT_CATALOG[params.kind];
  const { data: settings, error: settingsError } = await db.from("aio_company_settings").select("welfare_points").eq("company_id", params.companyId).single();
  if (settingsError) throw new Error("회사 행사는 DB 업데이트가 필요해요 (supabase/migrations/20261202000020_hr_welfare.sql).");
  const points = settings?.welfare_points ?? 0;
  if (params.mode === "strict" && points < def.cost) throw new Error(`복지 포인트가 모자라요 (필요 ${def.cost}점 · 보유 ${points}점).`);

  const honoree = params.kind === "mvp" ? await pickMvp(db, params.companyId) : null;
  if (def.needsHonoree && params.kind === "mvp" && !honoree) throw new Error("MVP 로 뽑을 직원이 없어요.");
  const title = (params.title?.trim() || `${def.emoji} ${def.label}${honoree ? ` — ${honoree.name}` : ""}`).slice(0, 80);

  const { data, error } = await db
    .from("aio_company_events")
    .insert({ company_id: params.companyId, kind: params.kind, title, event_date: params.date, honoree_id: honoree?.id ?? null, cost: def.cost, created_by: params.createdBy })
    .select("id, title")
    .single();
  if (error || !data) throw new Error(`행사 등록 실패: ${error?.message ?? "unknown"}`);
  if (def.cost) await db.from("aio_company_settings").update({ welfare_points: Math.max(0, points - def.cost) }).eq("company_id", params.companyId);
  return data;
}

/** 복지 포인트 적립 (업무일을 마칠 때 등) */
export async function earnWelfarePoints(db: AdminSupabase, companyId: string, amount: number): Promise<number | null> {
  const { data, error } = await db.from("aio_company_settings").select("welfare_points").eq("company_id", companyId).single();
  if (error || !data) return null;
  const next = Math.min(999, data.welfare_points + amount);
  await db.from("aio_company_settings").update({ welfare_points: next }).eq("company_id", companyId);
  return next;
}

/**
 * 인사팀 제안 결재 → 실행.
 *  - 승인: 연차면 다음 근무일 하루 쉼, 행사면 다음 근무일 퇴근 후에 연다,
 *          승진이면 바로 승진 (연봉 포함), 연봉 조정이면 새 연봉 적용
 *  - 반려 등: 제안을 declined 로 닫는다 (보류는 그대로 둔다)
 */
export async function executeHrProposal(db: AdminSupabase, companyId: string, proposalId: string, decision: string): Promise<void> {
  const { data: p } = await db.from("aio_hr_proposals").select("*").eq("id", proposalId).eq("company_id", companyId).maybeSingle();
  if (!p || p.status !== "pending") return;
  if (decision === "ON_HOLD") return;
  if (decision !== "APPROVED") {
    await db.from("aio_hr_proposals").update({ status: "declined" }).eq("id", p.id);
    // 승진이 반려되면 본인은 조금 실망한다 (요건은 그대로라 다음 정기 평가에서 다시 심사)
    if (p.kind === "promotion" && p.employee_id) await adjustCondition(db, companyId, [{ employeeId: p.employee_id, delta: { stamina: 0, morale: -4, reason: "승진 보류" } }]);
    return;
  }
  if (p.kind === "promotion" && p.employee_id) {
    await promoteEmployee(db, companyId, p.employee_id, "hr");
    await db.from("aio_hr_proposals").update({ status: "done" }).eq("id", p.id);
    return;
  }
  if (p.kind === "salary") {
    await applySalaryAdjustments(db, companyId, parseAdjustments(p.payload));
    await db.from("aio_hr_proposals").update({ status: "done" }).eq("id", p.id);
    return;
  }
  const { nextWorkday: day } = await companyDates(db, companyId);
  if (p.kind === "leave" && p.employee_id) {
    await db.from("aio_employees").update({ leave_until: day, leave_reason: `인사팀 제안 연차 — ${p.title}`.slice(0, 200) }).eq("id", p.employee_id).eq("company_id", companyId);
  } else if (p.kind === "event" && p.event_kind && p.event_kind in EVENT_CATALOG) {
    await scheduleEvent(db, { companyId, kind: p.event_kind as EventKind, date: day, createdBy: "hr", mode: "approved" });
  }
  await db.from("aio_hr_proposals").update({ status: "done" }).eq("id", p.id);
}
