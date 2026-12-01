import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { formatChatsForPrompt } from "@/lib/agents/prompts/team-chat";

/**
 * 이 업무일(run)에 내가 참여한 직원 톡방의 결론 + 내가 하기로 한 일 → 업무 지시에 넣을 텍스트.
 * 톡방 테이블이 없거나(마이그레이션 전) 참여한 방이 없으면 undefined.
 */
export async function teamChatsForPrompt(db: AdminSupabase, companyId: string, employeeId: string, runId: string | null): Promise<string | undefined> {
  if (!runId) return undefined;
  const { data, error } = await db
    .from("aio_chat_rooms")
    .select("title, summary, action_items, aio_chat_room_members!inner(employee_id)")
    .eq("company_id", companyId)
    .eq("run_id", runId)
    .eq("status", "concluded")
    .eq("aio_chat_room_members.employee_id", employeeId)
    .limit(5);
  if (error || !data?.length) return undefined;
  return formatChatsForPrompt(data, employeeId) || undefined;
}
