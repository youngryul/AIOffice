import type { Metadata } from "next";
import { CritterAvatar } from "@/components/app/critter";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCompany } from "@/lib/services/session";
import { ROLE_CATALOG, DEPARTMENT_LABELS } from "@/lib/agents/roles";
import { POSITION_CONFIG, nextPosition } from "@/lib/agents/positions";
import { modelFor } from "@/lib/agents/agent";
import { resolveEmployeeTools } from "@/lib/tools";
import { CUSTOM_ROLE_DEPARTMENTS, CUSTOM_ROLE_EMOJIS, parseCustomRole, parseCustomWork, roleTitleOf } from "@/lib/agents/custom-role";
import { TOOL_LABELS } from "@/lib/tools/types";
import { EMPLOYEE_STATUS_META, TASK_STATUS_LABELS } from "@/lib/labels";
import { FIRING_RULES } from "@/lib/agents/scoring";
import { POSITION_TITLES, SALARY_BANDS, bandPosition, criterionText, daysSince, formatSalary, promotionCheck, promotionSalary, salaryOf } from "@/lib/agents/career";
import { parseTranscript } from "@/lib/agents/prompts/hr-interview";
import type { Department, EmployeeStatus, Position, RoleKey, TaskStatus } from "@/lib/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScoreBar } from "@/components/ui/misc";
import { cn, formatDateTime, formatUsd } from "@/lib/utils";
import { dateInTz, daysAgoIso, startOfDayInTz } from "@/lib/time";
import { fireEmployee, promoteEmployee, revokeWarning } from "../actions";
import { EmployeeSettingsForm, RatingForm, SalaryForm, WarningForm } from "./settings-form";
import { CustomRoleForm } from "./custom-role-form";
import { parseOvertime } from "@/lib/agents/prompts/overtime";
import { affinityLabel } from "@/lib/agents/prompts/small-talk";
import { isOnLeave, moraleLabel, staminaLabel } from "@/lib/agents/condition";

export const metadata: Metadata = { title: "직원 상세" };

export default async function EmployeeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, companyId, settings } = await requireCompany();
  const { data: e } = await supabase.from("aio_employees").select("*").eq("id", id).eq("company_id", companyId).maybeSingle();
  if (!e) notFound();

  const dayStart = startOfDayInTz(new Date(), settings.timezone).toISOString();
  const [{ data: tasks }, { data: perf }, { data: usageToday }, { data: usageMonth }, { data: ceoMessages }, { data: ceoRequests }] = await Promise.all([
    supabase.from("aio_tasks").select("id, title, status, updated_at, last_error").eq("company_id", companyId).eq("assigned_employee", id).order("updated_at", { ascending: false }).limit(15),
    supabase.from("aio_employee_performance").select("*").eq("company_id", companyId).eq("employee_id", id).order("period_date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("aio_ai_usage").select("input_tokens, output_tokens, estimated_cost").eq("company_id", companyId).eq("employee_id", id).gte("created_at", dayStart),
    supabase.from("aio_ai_usage").select("estimated_cost").eq("company_id", companyId).eq("employee_id", id).gte("created_at", daysAgoIso(30)),
    // CEO 할 일 테이블이 없으면(마이그레이션 전) data 가 null → 섹션을 비워 둔다
    supabase.from("aio_employee_messages").select("id, kind, content, read_at, created_at").eq("company_id", companyId).eq("employee_id", id).order("created_at", { ascending: false }).limit(10),
    supabase
      .from("aio_ceo_todo_requests")
      .select("id, todos:aio_ceo_todos(id, title, status)")
      .eq("company_id", companyId)
      .eq("employee_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const openRequests = (ceoRequests ?? []).map((r) => r.todos).filter((t): t is NonNullable<typeof t> => t?.status === "open");

  const role = ROLE_CATALOG[e.role as RoleKey];
  const customDef = e.role === "custom" ? parseCustomRole(e.custom_role) : null;
  const position = e.position as Position;
  const cfg = POSITION_CONFIG[position];
  const next = nextPosition(position);
  const tools = resolveEmployeeTools(e);
  // 직접 만든 직무의 최근 결과물 (마이그레이션 전이면 stage = 'custom' 행이 없어 빈 목록)
  const { data: deliverables } =
    e.role === "custom"
      ? await supabase
          .from("aio_task_results")
          .select("id, output, created_at")
          .eq("company_id", companyId)
          .eq("employee_id", id)
          .eq("stage", "custom")
          .order("created_at", { ascending: false })
          .limit(5)
      : { data: [] };
  // 최근 야근 기록 (마이그레이션 전이면 stage = 'overtime' 행이 없어 빈 목록)
  const { data: overtimes } = await supabase
    .from("aio_task_results")
    .select("id, output, created_at")
    .eq("company_id", companyId)
    .eq("employee_id", id)
    .eq("stage", "overtime")
    .order("created_at", { ascending: false })
    .limit(5);
  // 경고 내역 (마이그레이션 전이면 테이블이 없어 data 가 null → 빈 목록)
  const { data: warnings } = await supabase
    .from("aio_employee_warnings")
    .select("id, reason, source, revoked_at, created_at")
    .eq("company_id", companyId)
    .eq("employee_id", id)
    .order("created_at", { ascending: false })
    .limit(20);
  const activeWarnings = (warnings ?? []).filter((w) => !w.revoked_at).length;
  // 동료와의 친밀도 (점심 사담으로 쌓임, 마이그레이션 전이면 빈 목록)
  const { data: relationRows } = await supabase
    .from("aio_employee_relationships")
    .select("employee_a, employee_b, affinity, talks")
    .eq("company_id", companyId)
    .or(`employee_a.eq.${id},employee_b.eq.${id}`);
  const { data: colleagues } = relationRows?.length
    ? await supabase.from("aio_employees").select("id, name, avatar, role, is_active").eq("company_id", companyId)
    : { data: [] };
  const relations = (relationRows ?? [])
    .map((r) => ({ ...r, other: (colleagues ?? []).find((c) => c.id === (r.employee_a === id ? r.employee_b : r.employee_a)) }))
    .filter((r) => r.other?.is_active)
    .sort((a, b) => b.affinity - a.affinity);
  // 컨디션 변화 기록 (마이그레이션 전이면 빈 목록, e.stamina 는 undefined)
  const { data: conditionLog } = await supabase
    .from("aio_employee_condition_log")
    .select("id, stamina_delta, morale_delta, reason, created_at")
    .eq("company_id", companyId)
    .eq("employee_id", id)
    .order("created_at", { ascending: false })
    .limit(8);
  // 연봉 · 승진 (마이그레이션 전이면 기록이 빈 목록, 연봉은 직급 입사 연봉으로 표시)
  const [{ data: salaryHistory }, { data: interviews }, { count: completed30 }] = await Promise.all([
    supabase.from("aio_salary_history").select("id, salary_before, salary_after, kind, grade, reason, created_at").eq("company_id", companyId).eq("employee_id", id).order("created_at", { ascending: false }).limit(8),
    supabase.from("aio_hr_interviews").select("id, kind, summary, concern, hr_opinion, recommendation, transcript, created_at").eq("company_id", companyId).eq("employee_id", id).order("created_at", { ascending: false }).limit(5),
    supabase.from("aio_tasks").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("assigned_employee", id).in("status", ["DONE", "APPROVED"]).gte("created_at", daysAgoIso(30)),
  ]);
  const salary = salaryOf(e);
  const band = SALARY_BANDS[e.position as Position];
  const promo = promotionCheck(e.position, {
    daysInPosition: daysSince(e.position_since ?? e.hired_at),
    overall: Number(perf?.overall ?? e.performance_score),
    approvalRate: Number(perf?.approval_rate ?? e.approval_rate),
    accuracy: Number(perf?.accuracy ?? e.accuracy_score),
    completedTasks: completed30 ?? 0,
    activeWarnings,
  });
  const hasCondition = typeof e.stamina === "number";
  const onLeave = hasCondition && isOnLeave(e.leave_until, dateInTz(new Date(), settings?.timezone ?? "Asia/Seoul"));
  const meta = EMPLOYEE_STATUS_META[e.status as EmployeeStatus];
  const tokensToday = (usageToday ?? []).reduce((s, u) => s + u.input_tokens + u.output_tokens, 0);
  const costToday = (usageToday ?? []).reduce((s, u) => s + Number(u.estimated_cost), 0);
  const costMonth = (usageMonth ?? []).reduce((s, u) => s + Number(u.estimated_cost), 0);

  const metrics = [
    ["Accuracy", perf?.accuracy ?? e.accuracy_score],
    ["CEO Approval Rate", perf?.approval_rate ?? e.approval_rate],
    ["Useful Insight", perf?.useful_insight ?? 0],
    ["Originality", perf?.originality ?? 0],
    ["Task Completion", perf?.task_completion ?? 0],
    ["Content Performance", perf?.content_performance ?? 0],
  ] as const;

  return (
    <div className="grid gap-6">
      <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5 sm:flex-row sm:items-center">
        <span className="flex size-24 shrink-0 items-center justify-center rounded-full bg-muted" aria-hidden>
          <CritterAvatar role={e.role} avatar={e.avatar} status={e.status as EmployeeStatus} size="lg" />
        </span>
        <div className="flex-1">
          <h1 className="text-2xl font-bold">{e.name}</h1>
          <p className="text-sm text-muted-foreground">
            {roleTitleOf(e)}
            {customDef ? " ✨" : ""} · {DEPARTMENT_LABELS[e.department as Department]}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant="outline">
              {POSITION_TITLES[e.position as Position]} · {cfg.label} (Lv.{cfg.level})
            </Badge>
            <Badge variant="secondary">💰 {formatSalary(salary)}</Badge>
            <span className={`rounded-full px-2.5 py-0.5 text-xs ${meta.tone}`}>
              {meta.emoji} {meta.label}
            </span>
            {!e.is_active ? <Badge variant="danger">퇴사{e.fired_reason ? ` · ${e.fired_reason}` : ""}</Badge> : null}
            {e.is_active && activeWarnings ? (
              <Badge variant={activeWarnings >= FIRING_RULES.maxWarnings - 1 ? "danger" : "warning"}>
                ⚠️ 경고 {activeWarnings}/{FIRING_RULES.maxWarnings}
              </Badge>
            ) : null}
            {e.promotion_candidate ? <Badge variant="success">승진 후보</Badge> : null}
          </div>
          {!e.is_active && e.fired_at ? <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(e.fired_at)} 해고</p> : null}
        </div>
        {e.is_active ? (
          <div className="flex gap-2">
            {next ? (
              <form action={promoteEmployee.bind(null, e.id)}>
                <Button variant={e.promotion_candidate ? "default" : "outline"} size="sm">
                  {POSITION_TITLES[next]} 로 승진
                </Button>
              </form>
            ) : null}
            <form action={fireEmployee.bind(null, e.id)}>
              <Button variant="destructive" size="sm">
                해고
              </Button>
            </form>
          </div>
        ) : null}
      </div>

      {e.role === "custom" ? (
        <section className="grid gap-4 rounded-2xl border-2 border-dashed bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="grid gap-1">
              <h2 className="text-sm font-semibold">✨ 직접 만든 직무</h2>
              {customDef ? (
                <p className="text-sm text-muted-foreground">{customDef.description}</p>
              ) : (
                <p className="text-sm text-rose-600">직무 정의가 비어 있어 업무를 하지 않고 있어요. 직무를 정의해 주세요.</p>
              )}
            </div>
            {e.is_active ? (
              <CustomRoleForm
                employeeId={e.id}
                current={{
                  ...(customDef ?? { title: "", description: "", duties: [], deliverable: "", web_search: false }),
                  department: e.department,
                  avatar: e.avatar,
                }}
                departments={CUSTOM_ROLE_DEPARTMENTS.map((d) => ({ key: d, label: DEPARTMENT_LABELS[d] }))}
                emojis={CUSTOM_ROLE_EMOJIS}
              />
            ) : null}
          </div>
          {customDef ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">매일 만들 결과물</dt>
                <dd>{customDef.deliverable}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">웹 검색</dt>
                <dd>
                  {customDef.web_search ? (tools.includes("webSearch") ? "사용" : `켜 두었지만 ${cfg.label} 직급에서는 쓸 수 없어요 (승진하면 사용)`) : "사용 안 함"}
                </dd>
              </div>
            </dl>
          ) : null}
          <div className="grid gap-2">
            <h3 className="text-sm font-semibold">최근 결과물</h3>
            {deliverables?.length ? (
              <ul className="grid gap-2">
                {deliverables.map((d) => {
                  const out = parseCustomWork(d.output);
                  if (!out) return null;
                  return (
                    <li key={d.id}>
                      <details className="group rounded-lg bg-muted/60 p-3">
                        <summary className="cursor-pointer text-sm font-medium">
                          {out.deliverable_title} <span className="text-xs font-normal text-muted-foreground">· {formatDateTime(d.created_at)}</span>
                        </summary>
                        <div className="mt-2 grid gap-2 text-sm">
                          <p className="text-muted-foreground">{out.summary}</p>
                          <p className="rounded-md bg-card p-3 whitespace-pre-wrap">{out.deliverable}</p>
                          {out.key_points.length ? (
                            <ul className="list-disc pl-4">
                              {out.key_points.map((k) => (
                                <li key={k}>{k}</li>
                              ))}
                            </ul>
                          ) : null}
                          {out.ceo_needs ? <p className="rounded-md bg-amber-100 p-2 text-amber-900">🙋 CEO 에게: {out.ceo_needs}</p> : null}
                        </div>
                      </details>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">아직 결과물이 없어요. 다음 업무일(개발 · 디자인 · 전문 직무 단계)에 첫 결과물을 만들어요.</p>
            )}
          </div>
        </section>
      ) : null}

      {hasCondition ? (
        <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="컨디션">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold">🩺 컨디션</h2>
              <p className="text-xs text-muted-foreground">체력이 20 이하면 다음 근무일 번아웃 연차, 사기가 10 이하면 스스로 퇴사해요. 컨디션은 업무 지시와 아침 회의 배정에 반영돼요.</p>
            </div>
            {e.leave_until && (onLeave || e.leave_until > dateInTz(new Date(), settings?.timezone ?? "Asia/Seoul")) ? (
              <Badge variant="success">🏖️ {onLeave ? "연차 중" : `${e.leave_until} 연차`}{e.leave_reason ? ` · ${e.leave_reason}` : ""}</Badge>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { label: "🔋 체력", value: e.stamina, state: staminaLabel(e.stamina) },
              { label: "😊 사기", value: e.morale, state: moraleLabel(e.morale) },
            ].map((s) => (
              <div key={s.label} className="grid gap-1">
                <div className="flex justify-between text-sm">
                  <span>{s.label}</span>
                  <span className="tabular-nums">
                    {s.state.emoji} {s.state.label} · <b>{s.value}</b>
                  </span>
                </div>
                <ScoreBar value={s.value} />
              </div>
            ))}
          </div>
          {conditionLog?.length ? (
            <ul className="grid gap-1 text-xs">
              {conditionLog.map((l) => (
                <li key={l.id} className="flex justify-between gap-2 rounded-md bg-muted/60 px-3 py-1.5">
                  <span>{l.reason}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {l.stamina_delta ? `🔋${l.stamina_delta > 0 ? "+" : ""}${l.stamina_delta} ` : ""}
                    {l.morale_delta ? `😊${l.morale_delta > 0 ? "+" : ""}${l.morale_delta} ` : ""}· {formatDateTime(l.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {relations.length ? (
        <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="동료 관계">
          <div>
            <h2 className="font-semibold">🍱 동료 관계</h2>
            <p className="text-xs text-muted-foreground">점심 사담 분위기에 따라 친밀도(-10 ~ 10)가 오르내려요. 친한 동료는 업무 톡방에도 더 자주 불러요.</p>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {relations.map((r) => {
              const rel = affinityLabel(r.affinity);
              return (
                <li key={r.other!.id} className="flex items-center gap-3 rounded-lg bg-muted/60 p-3">
                  <CritterAvatar role={r.other!.role} avatar={r.other!.avatar} size="sm" />
                  <div className="grid min-w-0 flex-1 gap-1">
                    <span className="flex items-center justify-between gap-2 text-sm">
                      <Link href={`/employees/${r.other!.id}`} className="truncate font-medium hover:underline">
                        {r.other!.name}
                      </Link>
                      <span className="shrink-0 text-xs">
                        {rel.emoji} {rel.label} <span className="tabular-nums text-muted-foreground">({r.affinity > 0 ? "+" : ""}{r.affinity})</span>
                      </span>
                    </span>
                    <span className="relative h-1.5 overflow-hidden rounded-full bg-background" aria-hidden>
                      <span
                        className={cn("absolute inset-y-0 rounded-full", r.affinity >= 0 ? "left-1/2 bg-pink-400" : "right-1/2 bg-slate-400")}
                        style={{ width: `${(Math.abs(r.affinity) / 10) * 50}%` }}
                      />
                    </span>
                    <span className="text-[11px] text-muted-foreground">함께 점심 {r.talks}번</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {overtimes?.length ? (
        <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="야근 기록">
          <div>
            <h2 className="font-semibold">🌙 최근 야근 기록</h2>
            <p className="text-xs text-muted-foreground">퇴근 시간에 남은 일이 있으면 직원이 스스로 판단해 야근해요. 다 못 한 일은 다음 날 아침 회의로 넘어가요.</p>
          </div>
          <ul className="grid gap-2">
            {overtimes.map((o) => {
              const out = parseOvertime(o.output);
              if (!out) return null;
              return (
                <li key={o.id}>
                  <details className="group rounded-lg bg-muted/60 p-3">
                    <summary className="cursor-pointer text-sm font-medium">
                      {out.completed ? "✅" : "⏳"} {out.result_title} <span className="text-xs font-normal text-muted-foreground">· {formatDateTime(o.created_at)}</span>
                    </summary>
                    <div className="mt-2 grid gap-2 text-sm">
                      {out.reason ? <p className="text-muted-foreground">야근한 이유: {out.reason}</p> : null}
                      <p className="text-muted-foreground">{out.summary}</p>
                      <p className="rounded-md bg-card p-3 whitespace-pre-wrap">{out.result}</p>
                      {!out.completed && out.remaining ? <p className="rounded-md bg-amber-100 p-2 text-amber-900">⏳ 내일 이어서: {out.remaining}</p> : null}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="grid gap-4 rounded-xl border bg-card p-5" aria-label="연봉 · 승진">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold">💼 연봉 · 승진</h2>
            <p className="text-xs text-muted-foreground">
              인사팀이 14일마다 정기 평가(S~D)로 연봉 조정안을 올리고, 승진 요건을 모두 채우면 면담 후 승진 결재를 올려요.{" "}
              <Link href="/hr#career" className="text-primary hover:underline">
                직급 · 연봉 체계 보기
              </Link>
            </p>
          </div>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="grid content-start gap-2">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold tabular-nums">{formatSalary(salary)}</span>
              <span className="text-xs text-muted-foreground">
                {POSITION_TITLES[e.position as Position]} 밴드 {formatSalary(band.min)} ~ {formatSalary(band.max)}
              </span>
            </div>
            <ScoreBar value={bandPosition(salary, e.position)} />
            <p className="text-xs text-muted-foreground">
              밴드 안 위치 {bandPosition(salary, e.position)}%{salary >= band.max ? " · 상한 도달 — 승진해야 더 오를 수 있어요" : ""}
            </p>
            {e.is_active ? <SalaryForm employeeId={e.id} current={salary} min={band.min} max={band.max} /> : null}
            {salaryHistory?.length ? (
              <ul className="grid gap-1 text-xs">
                {salaryHistory.map((h) => (
                  <li key={h.id} className="flex justify-between gap-2 rounded-md bg-muted/60 px-3 py-1.5">
                    <span>
                      {h.kind === "promotion" ? "🎖️ 승진" : h.kind === "review" ? `📊 정기 평가${h.grade ? ` ${h.grade}` : ""}` : "✍️ CEO 조정"}
                      {h.reason && h.kind === "ceo" ? ` — ${h.reason}` : ""}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatSalary(h.salary_before)} → <b>{formatSalary(h.salary_after)}</b> · {formatDateTime(h.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="grid content-start gap-2">
            <h3 className="text-sm font-semibold">
              {promo.next ? `${POSITION_TITLES[promo.next]} 승진 요건` : "최고 직급이에요"}
              {promo.next ? (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {promo.criteria.filter((c) => c.ok).length}/{promo.criteria.length} 충족 · 승진 시 연봉 {formatSalary(promotionSalary(salary, promo.next))}
                </span>
              ) : null}
            </h3>
            {promo.criteria.length ? (
              <ul className="grid gap-1 text-sm">
                {promo.criteria.map((c) => (
                  <li key={c.key} className={cn("flex items-center gap-2", c.ok ? "" : "text-muted-foreground")}>
                    <span aria-hidden>{c.ok ? "✅" : "⬜"}</span>
                    {criterionText(c)}
                  </li>
                ))}
              </ul>
            ) : null}
            {promo.eligible ? <p className="text-xs text-emerald-700 dark:text-emerald-400">요건을 모두 채웠어요. 다음 정기 평가 때 인사팀이 면담 후 승진 결재를 올려요.</p> : null}
          </div>
        </div>
        {interviews?.length ? (
          <div className="grid gap-2">
            <h3 className="text-sm font-semibold">🗣️ 인사팀 면담 기록</h3>
            {interviews.map((iv) => (
              <details key={iv.id} className="rounded-lg bg-muted/60 p-3 text-sm">
                <summary className="cursor-pointer">
                  {iv.kind === "promotion" ? "🎖️ 승진 심사 면담" : "🫂 고충 면담"}
                  {iv.kind === "promotion" ? <Badge variant={iv.recommendation === "promote" ? "success" : "warning"} className="ml-2">{iv.recommendation === "promote" ? "추천" : "신중 검토"}</Badge> : null}
                  <span className="ml-2 text-xs text-muted-foreground">{formatDateTime(iv.created_at)}</span>
                  <span className="block text-muted-foreground">{iv.summary}</span>
                </summary>
                <ul className="mt-2 grid gap-1">
                  {parseTranscript(iv.transcript).map((l, i) => (
                    <li key={i} className={cn("rounded-md px-3 py-1.5", l.speaker === "hr" ? "bg-card" : "bg-primary/10")}>
                      <b className="text-xs">{l.speaker === "hr" ? "인사팀장" : e.name}</b> {l.text}
                    </li>
                  ))}
                </ul>
                {iv.concern ? <p className="mt-2 text-xs">💬 직원 고민: {iv.concern}</p> : null}
                {iv.hr_opinion ? <p className="text-xs">🤝 인사팀 의견: {iv.hr_opinion}</p> : null}
              </details>
            ))}
          </div>
        ) : null}
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="grid content-start gap-3 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-semibold">성과 (최근 30일)</h2>
          <div className="text-3xl font-bold tabular-nums">{Math.round(Number(perf?.overall ?? e.performance_score))}</div>
          {metrics.map(([label, v]) => (
            <div key={label} className="grid gap-1">
              <div className="flex justify-between text-xs">
                <span>{label}</span>
                <span className="tabular-nums">{Math.round(Number(v))}</span>
              </div>
              <ScoreBar value={Number(v)} />
            </div>
          ))}
          <h3 className="mt-2 text-sm font-semibold">CEO 평가</h3>
          <RatingForm employeeId={e.id} current={perf?.ceo_rating ?? null} />
        </section>

        <section className="grid content-start gap-3 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-semibold">권한 · 모델 · 사용량</h2>
          <dl className="grid gap-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">사용 모델</dt>
              <dd>{modelFor(e)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">권한 (Authority)</dt>
              <dd className="flex flex-wrap gap-1">
                {cfg.permissions.map((p) => (
                  <Badge key={p} variant="secondary">
                    {p}
                  </Badge>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">사용 가능 Tool</dt>
              <dd className="flex flex-wrap gap-1">
                {tools.map((t) => (
                  <Badge key={t} variant="outline">
                    {TOOL_LABELS[t]}
                  </Badge>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">오늘 토큰 사용량</dt>
              <dd className="tabular-nums">
                {tokensToday.toLocaleString()} tokens · {formatUsd(costToday, 4)} / {formatUsd(e.daily_budget)}
              </dd>
              <ScoreBar className="mt-1" value={costToday} max={Math.max(Number(e.daily_budget), 0.0001)} />
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">최근 30일 비용</dt>
              <dd className="tabular-nums">{formatUsd(costMonth, 4)}</dd>
            </div>
          </dl>
          <h3 className="mt-2 text-sm font-semibold">주요 업무</h3>
          <ul className="list-disc pl-4 text-sm text-muted-foreground">
            {(customDef ? customDef.duties : role.duties).map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </section>

        <section className="grid content-start gap-3 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-semibold">최근 업무</h2>
          {tasks?.length ? (
            <ul className="grid gap-2">
              {tasks.map((t) => (
                <li key={t.id} className="text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span>{t.title}</span>
                    <Badge variant={t.status === "DONE" ? "success" : t.status === "FAILED" || t.status === "REJECTED" ? "danger" : "secondary"}>
                      {TASK_STATUS_LABELS[t.status as TaskStatus]}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{formatDateTime(t.updated_at)}</p>
                  {t.last_error ? <p className="text-xs text-rose-600">{t.last_error}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">아직 업무 기록이 없습니다.</p>
          )}
        </section>
      </div>

      <section className="grid gap-3 rounded-xl border bg-card p-5" aria-label="경고">
        <div>
          <h2 className="text-sm font-semibold">
            ⚠️ 경고 <span className="tabular-nums">{activeWarnings}/{FIRING_RULES.maxWarnings}</span>
          </h2>
          <p className="text-xs text-muted-foreground">
            해고 기준: 유효 경고 {FIRING_RULES.maxWarnings}회 누적, 또는 종합 성과 {FIRING_RULES.minOverall}점 미만 (최근 30일 끝난 업무 {FIRING_RULES.minFinishedTasks}건 이상 ·
            입사 {FIRING_RULES.minTenureDays}일 이후부터 판정). 성과는 매일 업무가 끝날 때 다시 계산돼요.
          </p>
        </div>
        {e.is_active ? <WarningForm employeeId={e.id} activeWarnings={activeWarnings} maxWarnings={FIRING_RULES.maxWarnings} /> : null}
        {warnings?.length ? (
          <ul className="grid gap-2">
            {warnings.map((w) => (
              <li key={w.id} className={`flex items-start justify-between gap-2 rounded-lg bg-muted/60 p-3 text-sm ${w.revoked_at ? "opacity-50" : ""}`}>
                <div className="grid gap-0.5">
                  <p className={w.revoked_at ? "line-through" : ""}>{w.reason}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(w.created_at)} · {w.source === "system" ? "시스템" : "CEO"}
                    {w.revoked_at ? ` · 철회됨 (${formatDateTime(w.revoked_at)})` : ""}
                  </p>
                </div>
                {e.is_active && !w.revoked_at ? (
                  <form action={revokeWarning.bind(null, e.id, w.id)}>
                    <Button size="sm" variant="ghost">
                      철회
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">받은 경고가 없습니다.</p>
        )}
      </section>

      <section className="grid gap-2 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">🌱 성장 지침 (주간 성과 면담)</h2>
          <Link href="/reviews" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
            면담하러 가기 →
          </Link>
        </div>
        {e.growth_focus ? (
          <>
            <p className="rounded-lg bg-muted/60 p-3 text-sm whitespace-pre-line">{e.growth_focus}</p>
            <p className="text-xs text-muted-foreground">이 지침은 {e.name} 님의 모든 AI 업무 지시에 함께 들어갑니다.</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">아직 면담에서 합의한 성장 지침이 없습니다.</p>
        )}
      </section>

      <section className="grid gap-3 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">📨 CEO 메시지 · 요청한 일</h2>
          <Link href="/ceo-todos" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
            CEO 할 일 보기 →
          </Link>
        </div>
        {openRequests.length ? (
          <div className="grid gap-1.5">
            <p className="text-xs font-semibold text-muted-foreground">CEO 에게 요청해 둔 일 {openRequests.length}건</p>
            <ul className="flex flex-wrap gap-1.5">
              {openRequests.map((t) => (
                <li key={t.id}>
                  <Link href={`/ceo-todos#${t.id}`} className="inline-flex rounded-full border px-2.5 py-0.5 text-xs hover:bg-accent">
                    ⏳ {t.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {ceoMessages?.length ? (
          <ul className="grid gap-2">
            {ceoMessages.map((m) => (
              <li key={m.id} className="grid gap-1 rounded-lg bg-muted/60 p-3">
                <p className="text-sm whitespace-pre-line">{m.content}</p>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(m.created_at)} ·{" "}
                  {m.read_at ? `✓ 읽음 (${formatDateTime(m.read_at)}) — 업무에 반영 중` : "아직 안 읽음 — 다음 업무 때 전달돼요"}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {e.name} 님에게 보낸 메시지가 없습니다. 면담에서 요청받은 CEO 할 일을 처리하면 이곳으로 메시지가 전달됩니다.
          </p>
        )}
      </section>

      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-4 text-sm font-semibold">직원 설정</h2>
        <EmployeeSettingsForm
          employee={{
            id: e.id,
            name: e.name,
            model: e.model,
            daily_budget: Number(e.daily_budget),
            token_budget: e.token_budget,
            personality: e.personality,
            system_prompt: e.system_prompt,
            interests: e.interests,
            specialty: e.specialty,
          }}
          defaultModel={modelFor({ model: null, position: e.position })}
        />
      </section>
    </div>
  );
}
