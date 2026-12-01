"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCompany } from "@/lib/services/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { acknowledgeDirective } from "@/lib/services/directives";
import { isMissingTableError } from "@/lib/services/reviews";
import type { BriefingDirective } from "@/lib/services/briefing";
import { parseTeamNotes } from "@/lib/agents/prompts/directive";
import { dateInTz } from "@/lib/time";
import type { Json } from "@/lib/supabase/database.types";

const DirectiveSchema = z.string().trim().min(1, "지시 내용을 입력하세요.").max(500, "지시는 500자 이내로 입력하세요.");
const NO_DIRECTIVE_REPLY = "알겠습니다! 오늘은 평소 계획대로 진행할게요. 필요하시면 언제든 다시 말씀해 주세요.";

/**
 * 아침 브리핑에서 CEO 가 오늘 업무 지시를 내린다 (null = "특별한 지시 없음").
 *  1) 지시를 먼저 저장 → 이 시점부터 모든 직원의 업무 프롬프트에 들어간다 (전사 공유)
 *  2) 비서실장이 접수 답변 + 직원별 적용 포인트를 만들어 같은 행에 채운다 (실패해도 1 은 유지)
 */
export async function postCeoDirective(content: string | null): Promise<{ error: string } | { directive: BriefingDirective }> {
  let text: string | null = null;
  if (content !== null) {
    const parsed = DirectiveSchema.safeParse(content);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "입력값 오류" };
    text = parsed.data;
  }
  const { companyId, settings } = await requireCompany();
  const db = createAdminClient();
  const today = dateInTz(new Date(), settings.timezone);

  const [{ data: earlier, error: loadError }, { data: chief }] = await Promise.all([
    db.from("aio_ceo_directives").select("content").eq("company_id", companyId).eq("directive_date", today).not("content", "is", null).order("created_at"),
    db.from("aio_employees").select("id").eq("company_id", companyId).eq("role", "chief_of_staff").eq("is_active", true).limit(1).maybeSingle(),
  ]);
  if (isMissingTableError(loadError)) return { error: "CEO 지시 테이블이 없습니다. 마이그레이션(20261201000020_ceo_directives.sql)을 먼저 적용하세요." };

  const { data: row, error } = await db
    .from("aio_ceo_directives")
    .insert({
      company_id: companyId,
      directive_date: today,
      content: text,
      cos_employee_id: chief?.id ?? null,
      cos_reply: text === null ? NO_DIRECTIVE_REPLY : null,
    })
    .select("id, content, cos_reply, team_notes, created_at")
    .single();
  if (error || !row) return { error: `지시 저장 실패: ${error?.message ?? "unknown"}` };

  let saved = row;
  if (text !== null) {
    const ack = await acknowledgeDirective(db, {
      companyId,
      today,
      directive: text,
      earlierToday: (earlier ?? []).map((d) => d.content as string),
    });
    const { data: updated } = await db
      .from("aio_ceo_directives")
      .update({ cos_reply: ack.reply, team_notes: ack.notes as unknown as Json, cos_employee_id: ack.cosId })
      .eq("id", row.id)
      .eq("company_id", companyId)
      .select("id, content, cos_reply, team_notes, created_at")
      .single();
    if (updated) saved = updated;
  }

  const notes = parseTeamNotes(saved.team_notes);
  const { data: people } = notes.length
    ? await db.from("aio_employees").select("id, name, role, avatar").eq("company_id", companyId).in("id", notes.map((n) => n.employee_id))
    : { data: [] };
  const byId = new Map((people ?? []).map((p) => [p.id, p]));

  revalidatePath("/dashboard");
  revalidatePath("/office");
  return {
    directive: {
      id: saved.id,
      content: saved.content,
      cosReply: saved.cos_reply,
      createdAt: saved.created_at,
      notes: notes.flatMap((n) => {
        const p = byId.get(n.employee_id);
        return p ? [{ employee: { id: p.id, name: p.name, role: p.role, avatar: p.avatar }, note: n.note }] : [];
      }),
    },
  };
}
