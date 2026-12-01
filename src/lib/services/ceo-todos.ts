import "server-only";
import type { AdminSupabase } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import {
  composeResolutionMessage,
  formatCeoMessages,
  higherPriority,
  isCeoTodoPriority,
  matchExistingTodo,
  type CeoTodoPriority,
  type CeoTodoResolution,
} from "@/lib/agents/prompts/ceo-todos";
import type { PerformanceReviewSummary } from "@/lib/agents/schemas";
import { daysAgoIso } from "@/lib/time";

export type CeoTodoRow = Tables<"aio_ceo_todos">;
export type EmployeeMessageRow = Tables<"aio_employee_messages">;

export interface OpenCeoTodo {
  id: string;
  title: string;
  priority: CeoTodoPriority;
  requesters: string[];
}

type CeoRequest = PerformanceReviewSummary["ceo_requests"][number];

/** 지금 열려 있는 CEO 할 일 (면담 정리 시 같은 요청을 합치는 데 쓴다). 테이블이 없으면 빈 목록 */
export async function loadOpenCeoTodos(db: AdminSupabase, companyId: string): Promise<OpenCeoTodo[]> {
  const { data, error } = await db
    .from("aio_ceo_todos")
    .select("id, title, priority, requests:aio_ceo_todo_requests(employees:aio_employees(name))")
    .eq("company_id", companyId)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) return [];
  return (data ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    priority: isCeoTodoPriority(t.priority) ? t.priority : "normal",
    requesters: (t.requests ?? []).map((r) => r.employees?.name).filter((n): n is string => Boolean(n)),
  }));
}

/**
 * 면담에서 나온 요청을 CEO 할 일로 만든다.
 * 이미 열려 있는 같은 일이 있으면 새로 만들지 않고 요청자로만 추가한다 (우선순위는 더 급한 쪽으로).
 * @returns 기록한 요청 수
 */
export async function recordReviewCeoRequests(
  db: AdminSupabase,
  params: { companyId: string; employeeId: string; reviewId: string; requests: CeoRequest[]; openTodos: OpenCeoTodo[] },
): Promise<number> {
  const { companyId, employeeId, reviewId } = params;
  const openTodos = [...params.openTodos];
  let recorded = 0;

  for (const req of params.requests.slice(0, 3)) {
    const title = req.title.trim().slice(0, 200);
    if (!title) continue;
    const detail = req.detail.trim().slice(0, 1000) || null;
    const priority: CeoTodoPriority = isCeoTodoPriority(req.priority) ? req.priority : "normal";

    let todoId: string;
    const match = matchExistingTodo(req, openTodos);
    if (match >= 0) {
      const existing = openTodos[match];
      todoId = existing.id;
      const bumped = higherPriority(existing.priority, priority);
      if (bumped !== existing.priority) {
        await db.from("aio_ceo_todos").update({ priority: bumped }).eq("id", todoId).eq("company_id", companyId);
        existing.priority = bumped;
      }
    } else {
      const { data, error } = await db
        .from("aio_ceo_todos")
        .insert({ company_id: companyId, title, detail, priority, source: "review" })
        .select("id")
        .single();
      if (error || !data) throw new Error(`CEO 할 일 저장 실패: ${error?.message ?? "unknown"}`);
      todoId = data.id;
      // 같은 면담에서 비슷한 요청이 또 나오면 이 항목으로 합쳐지도록 목록 끝에 붙인다 (AI 가 고른 번호는 바뀌지 않음)
      openTodos.push({ id: todoId, title, priority, requesters: [] });
    }

    // 같은 직원이 같은 일을 다시 요청하면 최신 면담 · 요청 내용으로 갱신
    const { error } = await db
      .from("aio_ceo_todo_requests")
      .upsert({ company_id: companyId, todo_id: todoId, employee_id: employeeId, review_id: reviewId, request_note: detail }, { onConflict: "todo_id,employee_id" });
    if (error) throw new Error(`요청자 저장 실패: ${error.message}`);
    recorded++;
  }
  return recorded;
}

/**
 * CEO 가 할 일을 완료/보류 처리 → 요청한 (재직 중인) 직원 전원에게 메시지를 보낸다.
 * @returns 메시지를 받은 직원 수
 */
export async function resolveCeoTodo(
  db: AdminSupabase,
  params: { companyId: string; todoId: string; status: CeoTodoResolution; note: string | null },
): Promise<{ notified: number }> {
  const { companyId, todoId, status, note } = params;
  // status = open 조건으로 갱신 → 두 번 눌러도 메시지는 한 번만 간다
  const { data: todo, error } = await db
    .from("aio_ceo_todos")
    .update({ status, resolution_note: note, resolved_at: new Date().toISOString() })
    .eq("id", todoId)
    .eq("company_id", companyId)
    .eq("status", "open")
    .select("id, title")
    .maybeSingle();
  if (error) throw new Error(`처리 실패: ${error.message}`);
  if (!todo) throw new Error("이미 처리했거나 없는 할 일입니다.");

  const { data: requests } = await db
    .from("aio_ceo_todo_requests")
    .select("employee_id, employees:aio_employees(is_active)")
    .eq("todo_id", todo.id)
    .eq("company_id", companyId);
  const recipients = [...new Set((requests ?? []).filter((r) => r.employees?.is_active).map((r) => r.employee_id))];
  if (!recipients.length) return { notified: 0 };

  const content = composeResolutionMessage({ status, title: todo.title, note });
  const kind = status === "done" ? "ceo_todo_done" : "ceo_todo_dismissed";
  const { error: msgError } = await db
    .from("aio_employee_messages")
    .insert(recipients.map((employeeId) => ({ company_id: companyId, employee_id: employeeId, sender: "ceo", kind, todo_id: todo.id, content })));
  if (msgError) throw new Error(`할 일은 처리했지만 직원에게 메시지를 보내지 못했습니다: ${msgError.message}`);
  return { notified: recipients.length };
}

/**
 * 직원 업무 프롬프트에 넣을 최근 CEO 메시지 (14일, 최대 5개).
 * 처음 프롬프트에 들어간 순간을 "읽음"으로 기록한다. 테이블이 없거나 메시지가 없으면 undefined.
 */
export async function ceoMessagesForPrompt(db: AdminSupabase, companyId: string, employeeId: string): Promise<string | undefined> {
  const { data, error } = await db
    .from("aio_employee_messages")
    .select("id, content, created_at, read_at")
    .eq("company_id", companyId)
    .eq("employee_id", employeeId)
    .gte("created_at", daysAgoIso(14))
    .order("created_at", { ascending: false })
    .limit(5);
  if (error || !data?.length) return undefined;
  const unread = data.filter((m) => !m.read_at).map((m) => m.id);
  if (unread.length) {
    await db.from("aio_employee_messages").update({ read_at: new Date().toISOString() }).in("id", unread).is("read_at", null);
  }
  return formatCeoMessages(data);
}

/** 성과 면담 스냅샷용 — 이 직원이 요청한 CEO 할 일 (진행 중 + 최근 14일 안에 답을 받은 것) */
export async function ceoRequestsForSnapshot(
  db: AdminSupabase,
  companyId: string,
  employeeId: string,
): Promise<{ open: string[]; resolved: { title: string; status: "done" | "dismissed"; note: string | null }[] } | undefined> {
  const { data, error } = await db
    .from("aio_ceo_todo_requests")
    .select("todos:aio_ceo_todos(title, status, resolution_note, resolved_at)")
    .eq("company_id", companyId)
    .eq("employee_id", employeeId)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) return undefined;
  const since = daysAgoIso(14);
  const todos = (data ?? []).map((r) => r.todos).filter((t): t is NonNullable<typeof t> => Boolean(t));
  return {
    open: todos.filter((t) => t.status === "open").map((t) => t.title).slice(0, 5),
    resolved: todos
      .filter((t) => (t.status === "done" || t.status === "dismissed") && t.resolved_at && t.resolved_at >= since)
      .slice(0, 5)
      .map((t) => ({ title: t.title, status: t.status as "done" | "dismissed", note: t.resolution_note })),
  };
}
