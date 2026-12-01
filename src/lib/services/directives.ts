import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import { AgentEmployee } from "@/lib/agents/agent";
import { ROLE_CATALOG } from "@/lib/agents/roles";
import { CeoDirectiveAckSchema } from "@/lib/agents/schemas";
import { directiveAckPrompt, type DirectiveTeamNote } from "@/lib/agents/prompts/directive";
import { getCompanyContext } from "@/lib/tools/companyContext";
import { errorMessage } from "@/lib/ai/errors";
import type { RoleKey } from "@/lib/types/domain";

const FALLBACK_REPLY = "알겠습니다, 대표님. 말씀하신 내용 그대로 전 직원에게 공유하고 오늘 업무 배정에 반영할게요.";

/**
 * 비서실장이 CEO 지시를 접수 → 접수 답변 + 직원별 적용 포인트.
 * AI 호출이 실패해도 지시는 그대로 공유되어야 하므로 기본 답변으로 대신한다.
 */
export async function acknowledgeDirective(
  db: AdminSupabase,
  params: { companyId: string; today: string; directive: string; earlierToday: string[] },
): Promise<{ cosId: string | null; reply: string; notes: DirectiveTeamNote[] }> {
  const { data: employees } = await db
    .from("aio_employees")
    .select("*")
    .eq("company_id", params.companyId)
    .eq("is_active", true)
    .order("level", { ascending: false })
    .order("created_at");
  const rows = employees ?? [];
  const cosRow = rows.find((e) => e.role === "chief_of_staff");
  const workers = rows.filter((e) => e.role !== "chief_of_staff");
  if (!cosRow || !workers.length) return { cosId: cosRow?.id ?? null, reply: FALLBACK_REPLY, notes: [] };

  try {
    const company = await getCompanyContext(db, params.companyId);
    const cos = new AgentEmployee(cosRow, db, company, null, params.today);
    const { output } = await cos.run({
      purpose: "ceo_directive_ack",
      schema: CeoDirectiveAckSchema,
      schemaName: "ceo_directive_ack",
      include: ["company"],
      reasoningEffort: "low",
      taskPrompt: directiveAckPrompt({
        directive: params.directive,
        earlierToday: params.earlierToday,
        employeesList: workers.map((e, i) => `[${i}] ${e.name} — ${ROLE_CATALOG[e.role as RoleKey]?.title ?? e.role}. 전문: ${e.specialty.slice(0, 5).join(", ")}`).join("\n"),
      }),
    });
    const notes = new Map<string, string>();
    for (const n of output.notes) {
      const emp = Number.isInteger(n.employee_index) ? workers[n.employee_index] : undefined;
      const note = n.note.trim().slice(0, 200);
      if (emp && note && !notes.has(emp.id)) notes.set(emp.id, note);
    }
    return {
      cosId: cosRow.id,
      reply: output.reply.trim().slice(0, 600) || FALLBACK_REPLY,
      // 직원 목록 순서대로 — 화면에서 "확인 ✓" 이 차례로 뜨는 순서가 된다
      notes: workers.flatMap((e) => (notes.has(e.id) ? [{ employee_id: e.id, note: notes.get(e.id)! }] : [])),
    };
  } catch (err) {
    console.error("[directives] ack failed", errorMessage(err));
    return { cosId: cosRow.id, reply: FALLBACK_REPLY, notes: [] };
  }
}
