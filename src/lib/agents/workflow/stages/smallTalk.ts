import "server-only";
import { SmallTalkTurnSchema } from "@/lib/agents/schemas";
import {
  TALK_ROUNDS,
  affinityLabel,
  clampAffinity,
  orderedPair,
  pairKey,
  planTalkGroups,
  roomAffinityChanges,
  roomMoodLine,
  smallTalkTurnPrompt,
  type OfficeNews,
  type TalkMember,
  type Vibe,
} from "@/lib/agents/prompts/small-talk";
import type { ChatLine } from "@/lib/agents/prompts/team-chat";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { loadAffinities, type Affinities } from "@/lib/services/relationships";
import { errorMessage } from "@/lib/ai/errors";
import { adjustCondition, type ConditionChange } from "@/lib/services/condition";
import { CONDITION_DELTAS } from "@/lib/agents/condition";
import { daysAgoIso } from "@/lib/time";
import type { AgentEmployee } from "../../agent";
import type { WorkflowContext } from "../context";

/**
 * 점심 사담 단계 (직원 톡방 다음, 점심시간).
 * 직원 2~3명이 업무와 상관없는 수다를 떨고, 분위기에 따라 서로의 친밀도가 오르내린다.
 * 사담 방은 kind = 'casual' 이고 결론 · 할 일을 남기지 않아 업무 지시에는 들어가지 않는다.
 */
export async function smallTalkStage(ctx: WorkflowContext) {
  const workers = ctx.employees.filter((e) => e.role !== "chief_of_staff");
  if (workers.length < 2) {
    ctx.log("직원이 2명 미만이라 점심 사담을 건너뜁니다.");
    return;
  }
  const affinities = await loadAffinities(ctx.db, ctx.company.id);
  if (!affinities.ready) {
    ctx.log("점심 사담은 DB 업데이트가 필요해 건너뜁니다 (supabase/migrations/20261202000010_small_talk.sql).");
    return;
  }

  const news = await officeNews(ctx);
  const byId = new Map(workers.map((e) => [e.id, e]));
  const groups = planTalkGroups(
    workers.map((e) => e.id),
    affinities.of,
  ).map((ids) => ids.map((id) => byId.get(id)!));

  await Promise.all(groups.map((members) => runTalk(ctx, members, news, affinities)));
  const alone = workers.filter((e) => !groups.some((g) => g.includes(e)));
  if (alone.length) ctx.log(`🍙 ${alone.map((e) => e.name).join(", ")} 님은 오늘 혼밥했어요.`);
}

/** 사담 화제로 쓸 최근 회사 소식 (실제로 있었던 일만) */
async function officeNews(ctx: WorkflowContext): Promise<OfficeNews[]> {
  const [{ data: people }, { data: overtimes }, { data: warnings }] = await Promise.all([
    ctx.db.from("aio_employees").select("id, name, is_active, fired_at, hired_at").eq("company_id", ctx.company.id),
    ctx.db.from("aio_task_results").select("employee_id").eq("company_id", ctx.company.id).eq("stage", "overtime").gte("created_at", daysAgoIso(2)),
    ctx.db.from("aio_employee_warnings").select("employee_id").eq("company_id", ctx.company.id).is("revoked_at", null).gte("created_at", daysAgoIso(3)),
  ]);
  const nameOf = new Map((people ?? []).map((p) => [p.id, p.name]));
  const news: OfficeNews[] = [];
  const add = (kind: OfficeNews["kind"], id: string | null) => {
    const name = id ? nameOf.get(id) : undefined;
    if (name && !news.some((n) => n.kind === kind && n.name === name)) news.push({ kind, name });
  };
  for (const p of people ?? []) if (!p.is_active && p.fired_at && p.fired_at >= daysAgoIso(7)) add("fired", p.id);
  for (const w of warnings ?? []) add("warning", w.employee_id);
  for (const o of overtimes ?? []) add("overtime", o.employee_id);
  for (const p of people ?? []) if (p.is_active && p.hired_at >= daysAgoIso(7)) add("hired", p.id);
  return news;
}

async function runTalk(ctx: WorkflowContext, members: AgentEmployee[], news: OfficeNews[], affinities: Affinities) {
  const [host, ...guests] = members;
  const { data: room, error } = await ctx.db
    .from("aio_chat_rooms")
    .insert({ company_id: ctx.company.id, run_id: ctx.run.id, kind: "casual", title: `🍱 ${members.map((m) => m.name).join(" · ")} 점심`, created_by: host.id })
    .select("id")
    .single();
  if (error || !room) {
    ctx.log(`🍱 ${host.name}: 사담 방 만들기 실패 (${error?.message ?? "unknown"})`);
    return;
  }
  await ctx.db.from("aio_chat_room_members").insert(members.map((m) => ({ room_id: room.id, employee_id: m.id, company_id: ctx.company.id })));
  await Promise.all(members.map((m) => m.setStatus("break")));

  const lines: ChatLine[] = [];
  const post = async (speaker: AgentEmployee | null, content: string, kind: "message" | "system" = "message") => {
    const text = content.trim().slice(0, 500);
    if (!text) return;
    if (speaker) lines.push({ speaker: speaker.name, content: text });
    const now = new Date().toISOString();
    await ctx.db.from("aio_chat_messages").insert({ company_id: ctx.company.id, room_id: room.id, employee_id: speaker?.id ?? null, kind, content: text, created_at: now });
    await ctx.db.from("aio_chat_rooms").update({ last_message_at: now }).eq("id", room.id);
  };
  // 각자 시점에서 본 참여자 목록 (나와의 사이 포함)
  const viewOf = (me: AgentEmployee): TalkMember[] =>
    members.map((m) => ({
      name: m.name,
      title: roleTitleOf(m.row),
      relation: m.id === me.id ? null : (({ label, emoji }) => `${label} ${emoji}`)(affinityLabel(affinities.of(me.id, m.id))),
    }));

  const lastVibe = new Map<string, Vibe>();
  try {
    await post(null, `${host.name} 님이 ${guests.map((g) => g.name).join(", ")} 님과 점심을 먹으러 갔어요.`, "system");
    const order = [host, ...guests];
    for (let round = 0; round < TALK_ROUNDS; round++) {
      for (const [i, m] of order.entries()) {
        try {
          const { output } = await m.run({
            purpose: "small_talk_turn",
            schema: SmallTalkTurnSchema,
            schemaName: "small_talk_turn",
            include: [],
            reasoningEffort: "low",
            taskPrompt: smallTalkTurnPrompt({
              personality: m.row.personality,
              members: viewOf(m),
              news,
              lines,
              opening: round === 0 && i === 0,
              lastRound: round === TALK_ROUNDS - 1,
            }),
          });
          await post(m, output.message);
          lastVibe.set(m.id, output.vibe);
        } catch (err) {
          ctx.log(`🍱 ${m.name}: 메시지 실패 (${errorMessage(err)})`);
        }
      }
    }

    // 분위기 → 친밀도
    const changes = roomAffinityChanges(
      members.map((m) => m.id),
      lastVibe,
    );
    const now = new Date().toISOString();
    const { error: relError } = await ctx.db.from("aio_employee_relationships").upsert(
      changes.map(({ a, b, delta }) => {
        const prev = affinities.rows.get(pairKey(a, b));
        return { company_id: ctx.company.id, ...orderedPair(a, b), affinity: clampAffinity((prev?.affinity ?? 0) + delta), talks: (prev?.talks ?? 0) + 1, updated_at: now };
      }),
      { onConflict: "employee_a,employee_b" },
    );
    if (relError) ctx.log(`🍱 친밀도 저장 실패 (${relError.message})`);
    // 즐거운 수다는 사기를 올리고, 어색한 점심은 조금 내린다
    await adjustCondition(
      ctx.db,
      ctx.company.id,
      members.flatMap((m): ConditionChange[] => {
        const v = lastVibe.get(m.id);
        return v === "good" ? [{ employeeId: m.id, delta: CONDITION_DELTAS.talkGood }] : v === "awkward" ? [{ employeeId: m.id, delta: CONDITION_DELTAS.talkAwkward }] : [];
      }),
    );
    const mood = roomMoodLine(members.map((m) => lastVibe.get(m.id)));
    await post(null, mood, "system");
    await ctx.db.from("aio_chat_rooms").update({ status: "concluded", concluded_at: now }).eq("id", room.id);

    const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? "";
    const moved = changes.filter((c) => c.delta !== 0).map((c) => `${nameOf(c.a)}↔${nameOf(c.b)} ${c.delta > 0 ? "+" : ""}${c.delta}`);
    ctx.log(`🍱 ${members.map((m) => m.name).join(" · ")} — ${mood}${moved.length ? ` (친밀도 ${moved.join(", ")})` : ""}`);
  } catch (err) {
    ctx.log(`🍱 점심 사담 정리 실패 (${errorMessage(err)})`);
  } finally {
    await Promise.all(members.map((m) => m.setStatus("working", null)));
  }
}
