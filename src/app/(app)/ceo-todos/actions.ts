"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCompany } from "@/lib/services/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveCeoTodo } from "@/lib/services/ceo-todos";
import { CEO_TODO_PRIORITIES } from "@/lib/agents/prompts/ceo-todos";
import { errorMessage } from "@/lib/ai/errors";

const Id = z.string().uuid();

function revalidate() {
  revalidatePath("/ceo-todos");
  // 사이드바 배지 · 면담 결과 · 직원 상세(받은 메시지)
  revalidatePath("/", "layout");
}

const CreateSchema = z.object({
  title: z.string().trim().min(1, "할 일을 입력하세요.").max(200, "200자 이내로 입력하세요."),
  detail: z.string().trim().max(1000, "메모는 1000자 이내로 입력하세요."),
  priority: z.enum(CEO_TODO_PRIORITIES),
});

/** CEO 가 직접 할 일을 추가 (요청한 직원 없음 → 처리해도 메시지는 가지 않는다) */
export async function createCeoTodo(formData: FormData): Promise<{ error?: string }> {
  const parsed = CreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "입력값 오류" };
  const { companyId } = await requireCompany();
  const { error } = await createAdminClient()
    .from("aio_ceo_todos")
    .insert({ company_id: companyId, title: parsed.data.title, detail: parsed.data.detail || null, priority: parsed.data.priority, source: "manual" });
  if (error) return { error: `저장 실패: ${error.message}` };
  revalidate();
  return {};
}

const ResolveSchema = z.object({
  todoId: Id,
  status: z.enum(["done", "dismissed"]),
  note: z.string().trim().max(1000, "메모는 1000자 이내로 입력하세요."),
});

/** 완료 / 진행 안 함 → 요청한 직원 전원에게 메시지 */
export async function resolveCeoTodoAction(input: z.input<typeof ResolveSchema>): Promise<{ error?: string; notified?: number }> {
  const parsed = ResolveSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "입력값 오류" };
  const { companyId } = await requireCompany();
  try {
    const { notified } = await resolveCeoTodo(createAdminClient(), {
      companyId,
      todoId: parsed.data.todoId,
      status: parsed.data.status,
      note: parsed.data.note || null,
    });
    revalidate();
    return { notified };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** 잘못 추출된 할 일 삭제 (직원에게 알리지 않는다) */
export async function deleteCeoTodoAction(todoId: string): Promise<{ error?: string }> {
  if (!Id.safeParse(todoId).success) return { error: "할 일을 찾을 수 없습니다." };
  const { companyId } = await requireCompany();
  const { error } = await createAdminClient().from("aio_ceo_todos").delete().eq("id", todoId).eq("company_id", companyId);
  if (error) return { error: `삭제 실패: ${error.message}` };
  revalidate();
  return {};
}
