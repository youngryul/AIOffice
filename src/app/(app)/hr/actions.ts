"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCompany } from "@/lib/services/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { scheduleEvent, companyDates } from "@/lib/services/hr";
import { EVENT_CATALOG, EVENT_KINDS } from "@/lib/agents/prompts/company-event";
import { errorMessage } from "@/lib/ai/errors";

export interface HrActionState {
  ok?: boolean;
  error?: string;
}

const EventSchema = z.object({
  kind: z.enum(EVENT_KINDS),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** CEO 가 직접 행사를 연다 (복지 포인트 사용) */
export async function planEvent(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const { companyId } = await requireCompany();
  const parsed = EventSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "행사 종류와 날짜를 확인하세요." };
  if (!EVENT_CATALOG[parsed.data.kind].plannable) return { error: "이 행사는 자동으로만 열려요." };
  const db = createAdminClient();
  const { today } = await companyDates(db, companyId);
  if (parsed.data.date < today) return { error: "오늘 이후 날짜를 고르세요." };
  try {
    await scheduleEvent(db, { companyId, kind: parsed.data.kind, date: parsed.data.date, createdBy: "ceo", mode: "strict" });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  revalidatePath("/hr");
  return { ok: true };
}

/** 예정된 행사 취소 (쓴 포인트는 돌려준다) */
export async function cancelEvent(eventId: string) {
  const { companyId } = await requireCompany();
  const db = createAdminClient();
  const { data: ev } = await db
    .from("aio_company_events")
    .update({ status: "cancelled" })
    .eq("id", eventId)
    .eq("company_id", companyId)
    .eq("status", "planned")
    .select("cost")
    .maybeSingle();
  if (ev?.cost) {
    const { data: s } = await db.from("aio_company_settings").select("welfare_points").eq("company_id", companyId).single();
    if (s) await db.from("aio_company_settings").update({ welfare_points: Math.min(999, s.welfare_points + ev.cost) }).eq("company_id", companyId);
  }
  revalidatePath("/hr");
}

/** CEO 가 직접 연차를 준다 (다음 근무일 하루) */
export async function grantLeave(employeeId: string) {
  const { companyId } = await requireCompany();
  const db = createAdminClient();
  const { nextWorkday } = await companyDates(db, companyId);
  await db.from("aio_employees").update({ leave_until: nextWorkday, leave_reason: "CEO 가 준 연차" }).eq("id", employeeId).eq("company_id", companyId).eq("is_active", true);
  revalidatePath("/hr");
  revalidatePath(`/employees/${employeeId}`);
}
