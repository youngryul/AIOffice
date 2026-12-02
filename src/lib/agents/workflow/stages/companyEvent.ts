import "server-only";
import { SmallTalkTurnSchema } from "@/lib/agents/schemas";
import {
  EVENT_CATALOG,
  MAX_EVENT_SPEAKERS,
  anniversaryDays,
  eventEffects,
  eventTurnPrompt,
  isEventKind,
  type EventKind,
} from "@/lib/agents/prompts/company-event";
import { affinityLabel, clampAffinity, orderedPair, pairKey, roomMoodLine, type Vibe } from "@/lib/agents/prompts/small-talk";
import type { ChatLine } from "@/lib/agents/prompts/team-chat";
import { roleTitleOf } from "@/lib/agents/custom-role";
import { loadAffinities } from "@/lib/services/relationships";
import { adjustCondition } from "@/lib/services/condition";
import { isMissingTableError } from "@/lib/services/reviews";
import { errorMessage } from "@/lib/ai/errors";
import type { AgentEmployee } from "../../agent";
import type { WorkflowContext } from "../context";

/**
 * 회사 행사 단계 (야근 다음, 퇴근 후).
 * 오늘(또는 지난) 날짜로 잡힌 행사가 있으면 연다. 없으면 근속 30일 단위 기념일인 직원의 근속 파티를 자동으로 연다.
 * 행사가 없으면 AI 호출 없이 끝난다.
 */
export async function companyEventStage(ctx: WorkflowContext) {
  const { data: planned, error } = await ctx.db
    .from("aio_company_events")
    .select("id, kind, title, honoree_id")
    .eq("company_id", ctx.company.id)
    .eq("status", "planned")
    .lte("event_date", ctx.today)
    .order("event_date")
    .limit(1);
  if (isMissingTableError(error)) {
    ctx.log("회사 행사는 DB 업데이트가 필요해 건너뜁니다 (supabase/migrations/20261202000020_hr_welfare.sql).");
    return;
  }
  let event = planned?.[0] ?? null;
  if (!event) event = await autoAnniversary(ctx);
  if (!event || !isEventKind(event.kind)) {
    ctx.log("🎉 오늘은 회사 행사가 없어요.");
    return;
  }
  if (ctx.employees.length < 2) {
    ctx.log("🎉 행사에 참여할 직원이 2명 미만이라 다음으로 미뤄요.");
    return;
  }
  await holdEvent(ctx, { id: event.id, kind: event.kind, title: event.title, honoreeId: event.honoree_id });
}

/** 근속 30일 단위 기념일인 직원이 있으면 근속 파티를 만든다 (하루 한 명) */
async function autoAnniversary(ctx: WorkflowContext) {
  const honoree = ctx.employees.find((e) => anniversaryDays(e.row.hired_at, ctx.today) !== null);
  if (!honoree) return null;
  const { data: already } = await ctx.db
    .from("aio_company_events")
    .select("id")
    .eq("company_id", ctx.company.id)
    .eq("kind", "anniversary")
    .eq("honoree_id", honoree.id)
    .eq("event_date", ctx.today)
    .limit(1);
  if (already?.length) return null;
  const days = anniversaryDays(honoree.row.hired_at, ctx.today);
  const { data } = await ctx.db
    .from("aio_company_events")
    .insert({ company_id: ctx.company.id, kind: "anniversary", title: `🎂 ${honoree.name} 님 근속 ${days}일 파티`, event_date: ctx.today, honoree_id: honoree.id, cost: 0, created_by: "system" })
    .select("id, kind, title, honoree_id")
    .single();
  return data;
}

async function holdEvent(ctx: WorkflowContext, event: { id: string; kind: EventKind; title: string; honoreeId: string | null }) {
  const def = EVENT_CATALOG[event.kind];
  const members = ctx.employees;
  const honoree = members.find((m) => m.id === event.honoreeId) ?? null;
  const affinities = await loadAffinities(ctx.db, ctx.company.id);

  const { data: room, error } = await ctx.db
    .from("aio_chat_rooms")
    .insert({ company_id: ctx.company.id, run_id: ctx.run.id, kind: "event", title: event.title, purpose: def.description, created_by: honoree?.id ?? members[0].id })
    .select("id")
    .single();
  if (error || !room) {
    ctx.log(`🎉 행사 방 만들기 실패 (${error?.message ?? "unknown"})`);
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

  // 말하는 사람: 주인공 먼저, 나머지는 무작위로 최대 MAX_EVENT_SPEAKERS 명. 적으면 두 바퀴
  const others = members.filter((m) => m !== honoree).sort(() => Math.random() - 0.5);
  const speakers = [...(honoree ? [honoree] : []), ...others].slice(0, MAX_EVENT_SPEAKERS);
  const order = speakers.length <= 3 ? [...speakers, ...speakers] : speakers;
  const lastVibe = new Map<string, Vibe>();

  try {
    await post(null, `${def.emoji} ${event.title} — ${def.description}`, "system");
    for (const [i, m] of order.entries()) {
      try {
        const { output } = await m.run({
          purpose: "company_event_turn",
          schema: SmallTalkTurnSchema,
          schemaName: "company_event_turn",
          include: [],
          reasoningEffort: "low",
          taskPrompt: eventTurnPrompt({
            kind: event.kind,
            title: event.title,
            honoree: honoree?.name ?? null,
            personality: m.row.personality,
            members: speakers.map((s) => ({
              name: s.name,
              title: roleTitleOf(s.row),
              relation: s.id === m.id ? null : (({ label, emoji }) => `${label} ${emoji}`)(affinityLabel(affinities.of(m.id, s.id))),
            })),
            lines,
            opening: i === 0,
          }),
        });
        await post(m, output.message);
        lastVibe.set(m.id, output.vibe);
      } catch (err) {
        ctx.log(`🎉 ${m.name}: 메시지 실패 (${errorMessage(err)})`);
      }
    }

    // 효과: 컨디션 + 친밀도 (주인공이 연차 중이어도 상은 받는다)
    const memberIds = [...new Set([...members.map((m) => m.id), ...(event.honoreeId ? [event.honoreeId] : [])])];
    const fx = eventEffects(event.kind, memberIds, event.honoreeId, affinities.of);
    await adjustCondition(
      ctx.db,
      ctx.company.id,
      fx.condition.map((c) => ({ employeeId: c.employeeId, delta: { stamina: c.stamina, morale: c.morale, reason: `${def.emoji} ${def.label}${c.employeeId === event.honoreeId ? " (주인공)" : ""}` } })),
    );
    if (affinities.ready && fx.pairs.length) {
      const now = new Date().toISOString();
      await ctx.db.from("aio_employee_relationships").upsert(
        fx.pairs.map(({ a, b, delta }) => {
          const prev = affinities.rows.get(pairKey(a, b));
          return { company_id: ctx.company.id, ...orderedPair(a, b), affinity: clampAffinity((prev?.affinity ?? 0) + delta), talks: prev?.talks ?? 0, updated_at: now };
        }),
        { onConflict: "employee_a,employee_b" },
      );
    }

    const mood = roomMoodLine(speakers.map((s) => lastVibe.get(s.id)));
    await post(null, `${mood} (${def.upside}${def.downside.startsWith("없음") ? "" : ` / ${def.downside}`})`, "system");
    const now = new Date().toISOString();
    await ctx.db.from("aio_chat_rooms").update({ status: "concluded", concluded_at: now }).eq("id", room.id);
    await ctx.db.from("aio_company_events").update({ status: "done", room_id: room.id, held_at: now, summary: mood }).eq("id", event.id);
    ctx.log(`🎉 ${event.title} — ${mood}`);
  } catch (err) {
    ctx.log(`🎉 행사 정리 실패 (${errorMessage(err)})`);
  } finally {
    await Promise.all(members.map((m) => m.setStatus("offline", null)));
  }
}
