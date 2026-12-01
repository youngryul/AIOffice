import type { Metadata } from "next";
import { requireCompany } from "@/lib/services/session";
import { getLatestRun, getOfficeEmployees } from "@/lib/services/queries";
import { featureFlags } from "@/lib/env";
import { resolveSchedule } from "@/lib/schedule";
import { dateInTz } from "@/lib/time";
import { CeoDirectiveBanner } from "@/components/app/ceo-directive-banner";
import { OfficeView } from "@/components/app/office-view";
import { WorkdayRunner } from "@/components/app/workday-runner";
import { PageHeader } from "@/components/ui/misc";

export const metadata: Metadata = { title: "오피스" };

export default async function OfficePage() {
  const { supabase, companyId, settings } = await requireCompany();
  const [employees, run, { data: directives }] = await Promise.all([
    getOfficeEmployees(supabase, companyId, settings.timezone),
    getLatestRun(supabase, companyId),
    supabase
      .from("aio_ceo_directives")
      .select("id, content")
      .eq("company_id", companyId)
      .eq("directive_date", dateInTz(new Date(), settings.timezone))
      .not("content", "is", null)
      .order("created_at"),
  ]);
  const schedule = resolveSchedule(settings.schedule);

  return (
    <div className="grid gap-6">
      <PageHeader title="AI 오피스" description="AI 직원들이 실제 회사처럼 출근해서 조사하고, 회의하고, 보고합니다." />
      <CeoDirectiveBanner directives={(directives ?? []).map((d) => ({ id: d.id, content: d.content as string }))} />
      <div className="rounded-xl border bg-card p-4">
        <WorkdayRunner initialRun={run} aiReady={featureFlags().openai} workMode={settings.work_mode as "REAL" | "FAST"} />
      </div>
      <OfficeView employees={employees} live={run?.status === "running"} />
      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">
          근무 시간표 ({settings.work_mode} MODE · {settings.timezone})
        </h2>
        <ol className="grid gap-1.5 text-sm sm:grid-cols-3 lg:grid-cols-5">
          {(
            [
              ["start", "출근"],
              ["morning_meeting", "아침 회의"],
              ["research", "자료 조사"],
              ["team_review", "팀 검토"],
              ["content", "콘텐츠 기획"],
              ["manager_review", "매니저 검토"],
              ["executive_meeting", "임원 회의"],
              ["ceo_report", "CEO 보고"],
              ["end", "퇴근 · 야근"],
            ] as const
          ).map(([key, label]) => (
            <li key={key} className="flex gap-2 rounded-lg bg-muted/50 px-3 py-1.5">
              <span className="font-mono tabular-nums">{schedule[key]}</span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
        {settings.work_mode === "FAST" ? (
          <p className="mt-3 text-xs text-muted-foreground">FAST MODE 에서는 위 시간표와 무관하게 버튼을 누르면 하루 업무 사이클을 몇 분 안에 실행합니다.</p>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">
            REAL MODE: 이 화면이나 대시보드를 열어 두면 위 시간표대로 출근 · 단계 진행 · 퇴근해요. 브라우저를 닫아도 진행되게 하려면 Supabase Cron 을 설정하세요 (설정 화면 안내 참고).
          </p>
        )}
      </section>
    </div>
  );
}
