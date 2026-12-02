import "server-only";
import { isSupportRole } from "@/lib/agents/roles";
import { OvertimeDecisionSchema, OvertimeWorkSchema } from "@/lib/agents/schemas";
import {
  collectLeftovers,
  overtimeDecisionPrompt,
  overtimeWorkPrompt,
  pickOvertimeItems,
  type Leftover,
  type StoredOvertime,
} from "@/lib/agents/prompts/overtime";
import { parseActionItems } from "@/lib/agents/prompts/team-chat";
import { resolveSchedule } from "@/lib/schedule";
import { isMissingTableError } from "@/lib/services/reviews";
import { errorMessage } from "@/lib/ai/errors";
import { adjustCondition } from "@/lib/services/condition";
import { CONDITION_DELTAS } from "@/lib/agents/condition";
import { toJson } from "@/lib/supabase/json";
import type { AgentEmployee } from "../../agent";
import type { WorkflowContext } from "../context";
import { runLimited, taskTypeForRole, updateTask } from "../helpers";

/**
 * 야근 단계 (CEO 보고 다음, 퇴근 시간).
 * 남은 일이 있는 직원만 야근할지 스스로 판단하고, 야근하는 직원은 고른 일을 끝낸다.
 * 야근하지 않거나 다 못 한 오늘 업무는 내일 아침 회의로 넘긴다 (run_id 를 비우면 아침 회의가 편입한다).
 */
export async function overtimeStage(ctx: WorkflowContext) {
  const workers = ctx.employees.filter((e) => !isSupportRole(e.role));
  const [{ data: tasks, error }, chats, { data: settings }] = await Promise.all([
    ctx.db
      .from("aio_tasks")
      .select("id, assigned_employee, title, description, priority, status, retry_count, last_error, keywords")
      .eq("company_id", ctx.company.id)
      .eq("run_id", ctx.run.id)
      .order("created_at"),
    ctx.db.from("aio_chat_rooms").select("title, action_items").eq("company_id", ctx.company.id).eq("run_id", ctx.run.id).eq("status", "concluded"),
    ctx.db.from("aio_company_settings").select("schedule").eq("company_id", ctx.company.id).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  // 톡방 테이블이 없으면(마이그레이션 전) 톡방 할 일 없이 진행
  const rooms = isMissingTableError(chats.error) ? [] : (chats.data ?? []).map((r) => ({ title: r.title, action_items: parseActionItems(r.action_items) }));
  const endTime = resolveSchedule(settings?.schedule).end;

  const people = workers
    .map((e) => ({ e, leftovers: collectLeftovers(e.id, tasks ?? [], rooms) }))
    .filter((p) => p.leftovers.length > 0);
  const onTime = workers.filter((e) => !people.some((p) => p.e.id === e.id));
  await Promise.all(onTime.map((e) => e.setStatus("offline", null)));
  if (!people.length) {
    ctx.log("🏠 남은 일이 없어 모두 정시 퇴근했어요.");
    await applyOvertimeCondition(ctx, workers, new Set());
    return;
  }

  // 1) 남은 일이 있는 직원만 야근할지 판단
  const doneOf = (id: string) => (tasks ?? []).filter((t) => t.assigned_employee === id && t.status === "DONE").map((t) => t.title);
  const decisions = await Promise.all(
    people.map(async ({ e, leftovers }) => {
      try {
        const { output } = await e.run({
          purpose: "overtime_decision",
          schema: OvertimeDecisionSchema,
          schemaName: "overtime_decision",
          include: ["company"],
          reasoningEffort: "low",
          taskPrompt: overtimeDecisionPrompt({ endTime, leftovers, doneToday: doneOf(e.id) }),
        });
        return { e, leftovers, items: pickOvertimeItems(output, leftovers), reason: output.reason.trim().slice(0, 300) };
      } catch (err) {
        ctx.log(`🌙 ${e.name}: 야근 판단 실패 (${errorMessage(err)}) — 정시 퇴근`);
        return { e, leftovers, items: [] as Leftover[], reason: "" };
      }
    }),
  );

  for (const d of decisions) {
    if (d.items.length) {
      await d.e.setStatus("overtime", null);
      ctx.log(`🌙 ${d.e.name} 야근: ${d.items.map((i) => i.title).join(", ")}${d.reason ? ` — ${d.reason}` : ""}`);
    } else {
      await d.e.setStatus("offline", null);
      ctx.log(`🏠 ${d.e.name} 정시 퇴근 (남은 일 ${d.leftovers.length}개는 내일로)${d.reason ? ` — ${d.reason}` : ""}`);
    }
  }

  // 2) 야근 — 최대 3명 동시, 한 사람의 일은 차례대로
  const stayers = decisions.filter((d) => d.items.length);
  const finished = new Set<string>();
  await runLimited(stayers, 3, async (d) => {
    for (const item of d.items) {
      const taskId = await doOvertime(ctx, d.e, item, d.reason).catch((err) => {
        ctx.log(`🌙 ${d.e.name}: "${item.title}" 야근 실패 (${errorMessage(err)})`);
        return null;
      });
      if (taskId) finished.add(taskId);
    }
    await d.e.setStatus("offline", null);
  });

  // 3) 끝내지 못한 오늘 업무(시작 못 함 · 하다 멈춤)는 내일 아침 회의로 넘긴다
  const carry = decisions.flatMap((d) =>
    d.leftovers.flatMap((l) => (l.kind === "task" && l.status !== "FAILED" && !finished.has(l.taskId) ? [l.taskId] : [])),
  );
  if (carry.length) {
    await ctx.db.from("aio_tasks").update({ run_id: null, status: "TODO" }).in("id", carry).eq("company_id", ctx.company.id);
    ctx.log(`📥 끝내지 못한 업무 ${carry.length}개를 내일 아침 회의로 넘겼어요.`);
  }
  await applyOvertimeCondition(ctx, workers, new Set(stayers.map((d) => d.e.id)));
}

/** 야근한 직원은 체력이 깎이고, 정시 퇴근한 직원은 조금 회복한다 */
async function applyOvertimeCondition(ctx: WorkflowContext, workers: AgentEmployee[], stayed: Set<string>) {
  await adjustCondition(
    ctx.db,
    ctx.company.id,
    workers.map((e) => ({ employeeId: e.id, delta: stayed.has(e.id) ? CONDITION_DELTAS.overtime : CONDITION_DELTAS.onTime })),
  );
}

/** 남은 일 하나를 야근으로 처리. 끝냈으면 그 업무 id 를 돌려준다 */
async function doOvertime(ctx: WorkflowContext, employee: AgentEmployee, item: Leftover, reason: string): Promise<string | null> {
  // 톡방에서 하기로 한 일은 업무가 없으니 야근 업무로 새로 만든다
  let taskId: string;
  if (item.kind === "task") {
    taskId = item.taskId;
  } else {
    const { data, error } = await ctx.db
      .from("aio_tasks")
      .insert({
        company_id: ctx.company.id,
        run_id: ctx.run.id,
        title: `[톡방] ${item.title}`.slice(0, 200),
        description: `직원 톡방 "${item.roomTitle}" 에서 하기로 한 일`,
        department: employee.row.department,
        task_type: taskTypeForRole(employee.role),
        assigned_employee: employee.id,
        priority: "medium",
        created_by: "system",
        source: "system",
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`업무 생성 실패: ${error?.message}`);
    taskId = data.id;
  }
  await updateTask(ctx.db, ctx.company.id, taskId, { status: "WORKING", started_at: new Date().toISOString() });
  await employee.setStatus("overtime", taskId);

  const keywords = item.kind === "task" && item.keywords.length ? item.keywords : [item.title];
  const { output } = await employee.run({
    purpose: "overtime_work",
    taskId,
    schema: OvertimeWorkSchema,
    schemaName: "overtime_work",
    include: ["company", "ceoPreferences", "memory", "projects", "trends"],
    // 웹 검색은 직급 · 직무가 허용할 때만 실제로 쓰인다 (resolveEmployeeTools)
    webSearchQueries: keywords.slice(0, 3),
    taskPrompt: overtimeWorkPrompt(item),
  });

  const stored: StoredOvertime = { ...output, reason, source: item.kind };
  const { error } = await ctx.db.from("aio_task_results").insert({
    company_id: ctx.company.id,
    task_id: taskId,
    employee_id: employee.id,
    stage: "overtime",
    output: toJson(stored),
    summary: output.summary,
    review_status: "passed",
    model: employee.model,
  });
  if (error) throw new Error(`야근 결과 저장 실패: ${error.message}`);

  if (output.completed) {
    await updateTask(ctx.db, ctx.company.id, taskId, { status: "DONE", completed_at: new Date().toISOString(), last_error: null });
    ctx.log(`✅ ${employee.name} 야근 완료: ${output.result_title}`);
    return taskId;
  }
  // 다 못 했으면 남은 것을 적어 내일로 넘긴다
  await updateTask(ctx.db, ctx.company.id, taskId, {
    status: "TODO",
    run_id: null,
    description: `${item.kind === "task" ? (item.description ?? "") : `직원 톡방 "${item.roomTitle}" 에서 하기로 한 일`}\n\n(야근 후 남은 것: ${output.remaining || "이어서 마무리"})`.trim(),
  });
  ctx.log(`🌙 ${employee.name}: "${output.result_title}" 일부 진행 — 남은 것은 내일로 (${output.remaining})`);
  return taskId;
}
