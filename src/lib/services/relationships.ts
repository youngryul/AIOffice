import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { isMissingTableError } from "@/lib/services/reviews";
import { pairKey } from "@/lib/agents/prompts/small-talk";

export interface Affinities {
  /** 친밀도 테이블이 있는가 (마이그레이션 적용 여부) */
  ready: boolean;
  /** 두 직원 사이 친밀도 (기록이 없으면 0) */
  of: (a: string, b: string) => number;
  /** 기록이 있는 쌍만 (pairKey → { affinity, talks }) */
  rows: Map<string, { affinity: number; talks: number }>;
}

/** 회사의 직원 친밀도 전체. 테이블이 없으면(마이그레이션 전) ready = false 이고 모두 0 */
export async function loadAffinities(db: AdminSupabase, companyId: string): Promise<Affinities> {
  const { data, error } = await db.from("aio_employee_relationships").select("employee_a, employee_b, affinity, talks").eq("company_id", companyId);
  const rows = new Map<string, { affinity: number; talks: number }>();
  for (const r of data ?? []) rows.set(pairKey(r.employee_a, r.employee_b), { affinity: r.affinity, talks: r.talks });
  return {
    ready: !isMissingTableError(error) && !error,
    of: (a, b) => rows.get(pairKey(a, b))?.affinity ?? 0,
    rows,
  };
}
