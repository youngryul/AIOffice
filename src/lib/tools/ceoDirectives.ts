import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { parseTeamNotes, type DirectiveForPrompt } from "@/lib/agents/prompts/directive";
// services/reviews 는 agent.ts 를 import 하므로 여기서 가져오면 agent.ts 와 순환 참조가 된다
const isMissingTable = (e: { code?: string; message?: string }) => e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(e.message ?? "");

/**
 * 그날(회사 타임존 날짜)의 CEO 지시 — "특별한 지시 없음"(content null)은 제외.
 * 테이블이 없으면(마이그레이션 전) 빈 배열 — 지시 기능이 없어도 업무는 돌아가야 한다.
 */
export async function getDirectivesForDate(db: AdminSupabase, companyId: string, date: string): Promise<DirectiveForPrompt[]> {
  const { data, error } = await db
    .from("aio_ceo_directives")
    .select("content, team_notes, created_at")
    .eq("company_id", companyId)
    .eq("directive_date", date)
    .not("content", "is", null)
    .order("created_at")
    .limit(10);
  if (error) {
    if (!isMissingTable(error)) console.error("[directives] load failed", error.message);
    return [];
  }
  return (data ?? []).map((d) => ({ content: d.content as string, createdAt: d.created_at, teamNotes: parseTeamNotes(d.team_notes) }));
}
