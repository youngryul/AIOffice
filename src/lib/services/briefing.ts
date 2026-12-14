import "server-only";
import { isSupportRole } from "@/lib/agents/roles";
import type { CompanySession } from "@/lib/services/session";
import { isMissingTableError } from "@/lib/services/reviews";
import { parseTeamNotes } from "@/lib/agents/prompts/directive";
import { resolveSchedule } from "@/lib/schedule";
import { dateInTz, isFirstOfMonthInTz, monthEnd, monthStartInTz, zonedParts } from "@/lib/time";

export interface BriefingPerson {
  id: string;
  name: string;
  role: string;
  avatar: string;
}

export interface BriefingTodo {
  id: string;
  title: string;
  detail: string | null;
  priority: "high" | "normal" | "low";
  requesters: (BriefingPerson & { note: string | null })[];
  createdAt: string;
}

export interface BriefingDirective {
  id: string;
  /** null = "특별한 지시 없음" */
  content: string | null;
  cosReply: string | null;
  notes: { employee: BriefingPerson; note: string }[];
  createdAt: string;
}

export interface MorningBriefingData {
  today: string;
  dateLabel: string;
  greeting: string;
  startTime: string;
  workMode: string;
  /** 오늘 업무 사이클 상태 — 브리핑 마지막에 "업무 시작" 을 권할지 결정한다 */
  runToday: "none" | "running" | "completed" | "stopped";
  chief: BriefingPerson | null;
  /** 지시를 공유받는 직원 (비서실장 제외) */
  employees: BriefingPerson[];
  todos: BriefingTodo[];
  todoCount: number;
  pendingApprovals: number;
  pendingReviews: number;
  reviewsOverdue: boolean;
  directives: BriefingDirective[];
  /** 마이그레이션이 적용되지 않아 지시를 저장할 수 없는 상태 */
  directivesUnavailable: boolean;
}

const PRIORITY_ORDER = { high: 0, normal: 1, low: 2 } as const;
const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
export const BRIEFING_TODO_LIMIT = 5;

function greetingFor(hour: number): string {
  if (hour < 5) return "늦은 시간까지 고생 많으세요";
  if (hour < 11) return "좋은 아침입니다";
  if (hour < 14) return "점심은 드셨어요";
  if (hour < 18) return "좋은 오후예요";
  return "오늘 하루도 고생 많으셨어요";
}

/** "전 직원 ○명" 처럼 쓰일 직원 표시 정보 */
function person(row: { id: string; name: string; role: string; avatar: string }): BriefingPerson {
  return { id: row.id, name: row.name, role: row.role, avatar: row.avatar };
}

/**
 * 대시보드 아침 브리핑에 필요한 데이터를 한 번에 모은다 (사용자 세션 + RLS).
 * CEO 할 일 / 지시 테이블이 아직 없으면(마이그레이션 전) 해당 부분만 비워 둔다.
 */
export async function loadMorningBriefing(session: CompanySession): Promise<MorningBriefingData> {
  const { supabase, companyId, settings } = session;
  const tz = settings.timezone;
  const now = new Date();
  const today = dateInTz(now, tz);
  const parts = zonedParts(now, tz);
  const monthStart = monthStartInTz(now, tz);

  const [employeesRes, todosRes, approvalsRes, reviewedRes, runRes, directivesRes] = await Promise.all([
    supabase.from("aio_employees").select("id, name, role, avatar").eq("company_id", companyId).eq("is_active", true).order("level", { ascending: false }).order("created_at"),
    supabase
      .from("aio_ceo_todos")
      .select("id, title, detail, priority, created_at, requests:aio_ceo_todo_requests(request_note, created_at, employee:aio_employees(id, name, role, avatar))", { count: "exact" })
      .eq("company_id", companyId)
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("aio_approvals").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "PENDING"),
    // 이번 달 안에 마친 면담 (월간 전환 전 이번 달의 주간 면담 포함) — 직원 수로 센다
    supabase.from("aio_performance_reviews").select("employee_id").eq("company_id", companyId).gte("week_start", monthStart).lte("week_start", monthEnd(monthStart)).eq("status", "completed"),
    supabase.from("aio_workday_runs").select("status").eq("company_id", companyId).eq("run_date", today).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("aio_ceo_directives").select("id, content, cos_reply, team_notes, created_at").eq("company_id", companyId).eq("directive_date", today).order("created_at"),
  ]);

  const employeeRows = employeesRes.data ?? [];
  const byId = new Map(employeeRows.map((e) => [e.id, person(e)]));
  const chiefRow = employeeRows.find((e) => e.role === "chief_of_staff");

  const todos: BriefingTodo[] = (todosRes.data ?? [])
    .map((t) => ({
      id: t.id,
      title: t.title,
      detail: t.detail,
      priority: (t.priority in PRIORITY_ORDER ? t.priority : "normal") as BriefingTodo["priority"],
      createdAt: t.created_at,
      requesters: (t.requests ?? []).flatMap((r) => (r.employee ? [{ ...person(r.employee), note: r.request_note }] : [])),
    }))
    // 우선순위 → 요청한 직원이 많은 순 → 최신순
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.requesters.length - a.requesters.length || b.createdAt.localeCompare(a.createdAt));

  const activeCount = employeeRows.length;
  const pendingReviews = reviewedRes.error ? 0 : Math.max(0, activeCount - new Set((reviewedRes.data ?? []).map((r) => r.employee_id)).size);
  const runStatus = runRes.data?.status;

  return {
    today,
    dateLabel: `${parts.month}월 ${parts.day}일 (${WEEKDAY_KO[parts.weekday]})`,
    greeting: greetingFor(parts.hour),
    startTime: resolveSchedule(settings.schedule).start,
    workMode: settings.work_mode,
    runToday: !runStatus ? "none" : runStatus === "running" ? "running" : runStatus === "completed" ? "completed" : "stopped",
    chief: chiefRow ? person(chiefRow) : null,
    employees: employeeRows.filter((e) => !isSupportRole(e.role)).map(person),
    todos: todos.slice(0, BRIEFING_TODO_LIMIT),
    todoCount: todosRes.error ? 0 : (todosRes.count ?? todos.length),
    pendingApprovals: approvalsRes.count ?? 0,
    pendingReviews,
    reviewsOverdue: pendingReviews > 0 && !isFirstOfMonthInTz(now, tz),
    directives: (directivesRes.data ?? []).map((d) => ({
      id: d.id,
      content: d.content,
      cosReply: d.cos_reply,
      createdAt: d.created_at,
      notes: parseTeamNotes(d.team_notes).flatMap((n) => {
        const employee = byId.get(n.employee_id);
        return employee ? [{ employee, note: n.note }] : [];
      }),
    })),
    directivesUnavailable: isMissingTableError(directivesRes.error),
  };
}
