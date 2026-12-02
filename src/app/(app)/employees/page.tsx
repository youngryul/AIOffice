import type { Metadata } from "next";
import Link from "next/link";
import { requireCompany } from "@/lib/services/session";
import { ROLE_CATALOG, DEPARTMENT_LABELS } from "@/lib/agents/roles";
import { POSITION_CONFIG } from "@/lib/agents/positions";
import { EMPLOYEE_STATUS_META } from "@/lib/labels";
import { FIRING_RULES } from "@/lib/agents/scoring";
import { CUSTOM_ROLE_DEPARTMENTS, CUSTOM_ROLE_EMOJIS, CUSTOM_ROLE_EXAMPLES, parseCustomRole, roleTitleOf } from "@/lib/agents/custom-role";
import type { Department, EmployeeStatus, Position } from "@/lib/types/domain";
import { Badge } from "@/components/ui/badge";
import { PageHeader, ScoreBar } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { formatUsd } from "@/lib/utils";
import { HireForm, type CustomRoleTemplate } from "./hire-form";
import { CritterAvatar } from "@/components/app/critter";
import { rehireEmployee } from "./actions";

export const metadata: Metadata = { title: "직원" };

export default async function EmployeesPage() {
  const { supabase, companyId } = await requireCompany();
  const { data: employees } = await supabase.from("aio_employees").select("*").eq("company_id", companyId).order("level", { ascending: false });
  const active = (employees ?? []).filter((e) => e.is_active);
  const former = (employees ?? []).filter((e) => !e.is_active);
  // 유효 경고 수 (마이그레이션 전이면 테이블이 없어 data 가 null → 모두 0)
  const { data: warningRows } = await supabase.from("aio_employee_warnings").select("employee_id").eq("company_id", companyId).is("revoked_at", null);
  const warningCount = new Map<string, number>();
  for (const w of warningRows ?? []) warningCount.set(w.employee_id, (warningCount.get(w.employee_id) ?? 0) + 1);

  // "눌러서 채우기": 이 회사에서 전에 만든 직무를 먼저, 그다음 예시 직무 (직무명 중복 제거)
  const madeBefore: CustomRoleTemplate[] = (employees ?? []).flatMap((e) => {
    const def = e.role === "custom" ? parseCustomRole(e.custom_role) : null;
    return def ? [{ ...def, department: e.department, avatar: e.avatar }] : [];
  });
  const seenTitles = new Set<string>();
  const templates = [...madeBefore, ...CUSTOM_ROLE_EXAMPLES].filter((t) => !seenTitles.has(t.title) && seenTitles.add(t.title)).slice(0, 8);

  return (
    <div className="grid gap-8">
      <PageHeader title="AI 직원" description="직급은 권한입니다 — 높을수록 더 좋은 모델, 더 큰 token budget, 더 많은 Tool, 검토 권한을 가집니다." />

      <section className="rounded-xl border bg-card p-5">
        <h2 className="mb-3 text-sm font-semibold">AI 직원 채용</h2>
        <HireForm
          roles={Object.values(ROLE_CATALOG)
            .filter((r) => r.key !== "custom")
            .map((r) => ({ key: r.key, label: `${r.avatar} ${r.title}` }))}
          positions={Object.entries(POSITION_CONFIG).map(([key, c]) => ({ key, label: `${c.label} (Lv.${c.level})` }))}
          departments={CUSTOM_ROLE_DEPARTMENTS.map((d) => ({ key: d, label: DEPARTMENT_LABELS[d] }))}
          emojis={CUSTOM_ROLE_EMOJIS}
          templates={templates}
        />
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {active.map((e) => {
          const meta = EMPLOYEE_STATUS_META[e.status as EmployeeStatus];
          return (
            <Link key={e.id} href={`/employees/${e.id}`} className="grid gap-3 rounded-2xl border bg-card p-4 transition-all hover:-translate-y-0.5 hover:border-primary/50">
              <div className="flex items-center gap-3">
                <span className="flex size-16 items-center justify-center rounded-full bg-muted" aria-hidden>
                  <CritterAvatar role={e.role} avatar={e.avatar} status={e.status as EmployeeStatus} size="md" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-[family-name:var(--font-cute)] text-lg leading-tight">{e.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {roleTitleOf(e)}
                    {e.role === "custom" ? " ✨" : ""}
                  </p>
                </div>
                {e.promotion_candidate ? <Badge variant="success">승진 후보</Badge> : null}
                {warningCount.get(e.id) ? (
                  <Badge variant={warningCount.get(e.id)! >= FIRING_RULES.maxWarnings - 1 ? "danger" : "warning"}>
                    ⚠️ {warningCount.get(e.id)}/{FIRING_RULES.maxWarnings}
                  </Badge>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                <Badge variant="outline">{POSITION_CONFIG[e.position as Position].label}</Badge>
                <Badge variant="secondary">{DEPARTMENT_LABELS[e.department as Department]}</Badge>
                <span className={`rounded-full px-2.5 py-0.5 ${meta.tone}`}>
                  {meta.emoji} {meta.label}
                </span>
              </div>
              <div className="grid gap-1">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>종합 성과</span>
                  <span className="tabular-nums">{Math.round(Number(e.performance_score))}</span>
                </div>
                <ScoreBar value={Number(e.performance_score)} />
              </div>
              <p className="text-xs text-muted-foreground">
                모델 {e.model ?? "직급 기본"} · 일일 예산 {formatUsd(e.daily_budget)} · max {e.token_budget.toLocaleString()} tokens
              </p>
            </Link>
          );
        })}
      </section>

      {former.length ? (
        <section className="grid gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">퇴사한 직원</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {former.map((e) => (
              <li key={e.id} className="flex items-center justify-between px-4 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <CritterAvatar role={e.role} avatar={e.avatar} status="offline" size="sm" className="grayscale" />
                  <Link href={`/employees/${e.id}`} className="hover:underline">
                    {e.name} · {roleTitleOf(e)}
                  </Link>
                  {e.fired_reason ? <Badge variant="danger">{e.fired_reason}</Badge> : null}
                </span>
                <form action={rehireEmployee.bind(null, e.id)}>
                  <Button size="sm" variant="outline">
                    재고용
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
