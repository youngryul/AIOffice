import "server-only";
import { isSupportRole } from "@/lib/agents/roles";
import { ChatConclusionSchema, ChatRoomProposalSchema, ChatTurnSchema, type ChatRoomProposal } from "@/lib/agents/schemas";
import {
  MAX_CHAT_ROUNDS,
  chatConclusionPrompt,
  chatTurnPrompt,
  planRooms,
  roomProposalPrompt,
  toStoredActionItems,
  type ChatColleague,
  type ChatLine,
  type RoomPlan,
} from "@/lib/agents/prompts/team-chat";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { recentTrends } from "@/lib/tools/trendSearch";
import { loadAffinities } from "@/lib/services/relationships";
import { relationHint } from "@/lib/agents/prompts/small-talk";
import { isMissingTableError } from "@/lib/services/reviews";
import { toJson } from "@/lib/supabase/json";
import { errorMessage } from "@/lib/ai/errors";
import type { AgentEmployee } from "../../agent";
import type { WorkflowContext } from "../context";

/**
 * 직원 톡방 단계 (팀 검토 다음).
 * 직원이 스스로 필요한 동료를 골라 단톡방을 만들고, 대화로 역할 · 방향을 정한 뒤 결론을 남긴다.
 * 결론과 참여자별 할 일은 이후 단계(분석 · 콘텐츠 · 개발/디자인)의 업무 지시에 들어간다.
 */
export async function teamChatStage(ctx: WorkflowContext) {
  const workers = ctx.employees.filter((e) => !isSupportRole(e.role));
  if (workers.length < 2) {
    ctx.log("직원이 2명 미만이라 직원 톡방을 건너뜁니다.");
    return;
  }
  // 톡방 테이블이 아직 없으면(마이그레이션 전) AI 호출 없이 건너뛴다
  const probe = await ctx.db.from("aio_chat_rooms").select("id", { head: true, count: "exact" }).eq("company_id", ctx.company.id).limit(1);
  if (isMissingTableError(probe.error)) {
    ctx.log("직원 톡방은 DB 업데이트가 필요해 건너뜁니다 (supabase/migrations/20261201000050_employee_chats.sql).");
    return;
  }

  const [{ data: tasks }, trends, affinities] = await Promise.all([
    ctx.db.from("aio_tasks").select("assigned_employee, title").eq("company_id", ctx.company.id).eq("run_id", ctx.run.id).order("created_at"),
    recentTrends(ctx.db, ctx.company.id, { runId: ctx.run.id, limit: 8 }),
    // 점심 사담으로 쌓인 친밀도 (마이그레이션 전이면 모두 0 → 표시 안 함)
    loadAffinities(ctx.db, ctx.company.id),
  ]);
  const taskOf = new Map<string, string>();
  for (const t of tasks ?? []) if (t.assigned_employee && !taskOf.has(t.assigned_employee)) taskOf.set(t.assigned_employee, t.title);
  const profile = (e: AgentEmployee): ChatColleague => ({ name: e.name, title: roleTitleOf(e.row), todayTask: taskOf.get(e.id) ?? null });
  const materials = trends.map((t) => `- ${t.name}: ${(t.summary ?? "").slice(0, 140)}`).join("\n");

  // 1) 각자 방이 필요한지 판단 (자기 자신을 뺀 동료 목록 기준)
  const othersOf = (i: number) => workers.map((_, j) => j).filter((j) => j !== i);
  const proposals = await Promise.all(
    workers.map(async (e, i): Promise<ChatRoomProposal | null> => {
      try {
        const { output } = await e.run({
          purpose: "team_chat_proposal",
          schema: ChatRoomProposalSchema,
          schemaName: "team_chat_proposal",
          include: ["company"],
          reasoningEffort: "low",
          taskPrompt: roomProposalPrompt({ myTask: taskOf.get(e.id) ?? null, colleagues: othersOf(i).map((j) => ({ ...profile(workers[j]), relation: relationHint(affinities.ready ? affinities.of(e.id, workers[j].id) : undefined) })), todayMaterials: materials }),
        });
        return output;
      } catch (err) {
        ctx.log(`💬 ${e.name}: 톡방 판단 실패 (${errorMessage(err)})`);
        return null;
      }
    }),
  );
  const plans = planRooms(proposals, (proposer, invite) => othersOf(proposer)[invite] ?? null);
  if (!plans.length) {
    ctx.log("💬 오늘은 따로 단톡방이 필요한 직원이 없었어요.");
    return;
  }

  // 2) 방마다 동시에 대화 (한 방 안에서는 차례대로)
  await Promise.all(plans.map((plan) => runRoom(ctx, plan, workers, profile)));
}

async function runRoom(ctx: WorkflowContext, plan: RoomPlan, workers: AgentEmployee[], profile: (e: AgentEmployee) => ChatColleague) {
  const creator = workers[plan.creatorIndex];
  const invitees = plan.inviteIndexes.map((i) => workers[i]);
  const members = [creator, ...invitees];
  const memberProfiles = members.map(profile);

  const { data: room, error } = await ctx.db
    .from("aio_chat_rooms")
    .insert({ company_id: ctx.company.id, run_id: ctx.run.id, title: plan.title, purpose: plan.purpose, created_by: creator.id })
    .select("id")
    .single();
  if (error || !room) {
    ctx.log(`💬 ${creator.name}: 톡방 만들기 실패 (${error?.message ?? "unknown"})`);
    return;
  }
  await ctx.db.from("aio_chat_room_members").insert(members.map((m) => ({ room_id: room.id, employee_id: m.id, company_id: ctx.company.id })));
  await Promise.all(members.map((m) => m.setStatus("meeting")));

  const lines: ChatLine[] = [];
  const post = async (speaker: AgentEmployee | null, content: string, kind: "message" | "system" = "message") => {
    const text = content.trim().slice(0, 1000);
    if (!text) return;
    if (speaker) lines.push({ speaker: speaker.name, content: text });
    const now = new Date().toISOString();
    await ctx.db.from("aio_chat_messages").insert({ company_id: ctx.company.id, room_id: room.id, employee_id: speaker?.id ?? null, kind, content: text, created_at: now });
    await ctx.db.from("aio_chat_rooms").update({ last_message_at: now }).eq("id", room.id);
  };

  try {
    await post(null, `${creator.name} 님이 ${invitees.map((m) => m.name).join(", ")} 님을 초대했어요.`, "system");
    await post(creator, plan.firstMessage || plan.purpose);

    // 초대받은 사람부터 돌아가며, 마지막에 방장. 한 라운드에서 모두 "정리해도 된다"고 하면 일찍 끝낸다
    const order = [...invitees, creator];
    for (let round = 0; round < MAX_CHAT_ROUNDS; round++) {
      let allReady = true;
      for (const m of order) {
        try {
          const { output } = await m.run({
            purpose: "team_chat_turn",
            schema: ChatTurnSchema,
            schemaName: "team_chat_turn",
            include: ["company"],
            reasoningEffort: "low",
            taskPrompt: chatTurnPrompt({
              roomTitle: plan.title,
              purpose: plan.purpose,
              myTask: profile(m).todayTask,
              members: memberProfiles,
              lines,
              lastRound: round === MAX_CHAT_ROUNDS - 1,
            }),
          });
          await post(m, output.message);
          if (!output.ready_to_wrap_up) allReady = false;
        } catch (err) {
          allReady = false;
          ctx.log(`💬 ${m.name}: 메시지 실패 (${errorMessage(err)})`);
        }
      }
      if (allReady) break;
    }

    // 3) 방장이 결론 정리
    const { output } = await creator.run({
      purpose: "team_chat_conclusion",
      schema: ChatConclusionSchema,
      schemaName: "team_chat_conclusion",
      include: ["company"],
      reasoningEffort: "low",
      taskPrompt: chatConclusionPrompt({ roomTitle: plan.title, purpose: plan.purpose, members: memberProfiles, lines }),
    });
    await post(creator, output.closing_message);
    const actionItems = toStoredActionItems(output, members.map((m) => ({ id: m.id, name: m.name })));
    await ctx.db
      .from("aio_chat_rooms")
      .update({ status: "concluded", summary: output.summary.trim().slice(0, 1000), action_items: toJson(actionItems), concluded_at: new Date().toISOString() })
      .eq("id", room.id);
    ctx.log(`💬 [${plan.title}] ${members.map((m) => m.name).join(" · ")} — ${output.summary.slice(0, 80)}`);
  } catch (err) {
    ctx.log(`💬 [${plan.title}] 대화 정리 실패 (${errorMessage(err)})`);
  } finally {
    await Promise.all(members.map((m) => m.setStatus("working", null)));
  }
}
