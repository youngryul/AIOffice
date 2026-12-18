import Link from "next/link";
import { LogOutIcon } from "lucide-react";
import { requireCompany } from "@/lib/services/session";
import { featureFlags } from "@/lib/env";
import { MobileNav, SidebarNav } from "@/components/app/sidebar-nav";
import { Badge } from "@/components/ui/badge";
import { signOut } from "@/app/(auth)/actions";
import { Critter } from "@/components/app/critter";
import { isFirstOfMonthInTz, monthEnd, monthStartInTz } from "@/lib/time";
import { UPLOAD_PENDING_STATUSES } from "@/lib/types/domain";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, company, settings, companyId, email } = await requireCompany();
  const monthStart = monthStartInTz(new Date(), settings.timezone);
  const [{ count: pendingApprovals }, { count: activeEmployees }, { data: reviewedThisMonth, error: reviewsError }, { count: openCeoTodos }, { count: pendingUploads }] = await Promise.all([
    supabase.from("aio_approvals").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "PENDING"),
    supabase.from("aio_employees").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("is_active", true),
    // 이번 달 안에 마친 면담 (월간 전환 전 이번 달의 주간 면담 포함) — 한 직원이 여러 번 했을 수 있어 직원 수로 센다
    supabase.from("aio_performance_reviews").select("employee_id").eq("company_id", companyId).gte("week_start", monthStart).lte("week_start", monthEnd(monthStart)).eq("status", "completed"),
    // 테이블이 없으면(마이그레이션 전) count 가 null → 배지 없음
    supabase.from("aio_ceo_todos").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "open"),
    // 결재는 통과했지만 아직 채널에 올리지 않은 콘텐츠
    supabase.from("aio_content_ideas").select("id", { count: "exact", head: true }).eq("company_id", companyId).in("status", [...UPLOAD_PENDING_STATUSES]),
  ]);
  // 이번 달(매월 1일 면담) 아직 면담을 마치지 않은 직원 수 — 테이블이 없으면(마이그레이션 전) 표시하지 않는다
  const pendingReviews = reviewsError ? 0 : Math.max(0, (activeEmployees ?? 0) - new Set((reviewedThisMonth ?? []).map((r) => r.employee_id)).size);
  // 1일이 지났는데 남아 있으면 "밀린 면담" — 그 달 안에는 언제든 이어서 할 수 있다
  const reviewsOverdue = pendingReviews > 0 && !isFirstOfMonthInTz(new Date(), settings.timezone);
  const flags = featureFlags();

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 print:!hidden hidden h-screen w-60 shrink-0 flex-col border-r-2 bg-card/80 p-4 lg:flex">
        <Link href="/dashboard" className="mb-6 flex items-center gap-2 px-2">
          <span className="flex size-11 items-center justify-center rounded-full bg-accent" aria-hidden>
            <Critter role="chief_of_staff" status="break" className="size-9 animate-wiggle" />
          </span>
          <span className="grid leading-tight">
            <span className="truncate font-[family-name:var(--font-cute)] text-base">{company.name}</span>
            <span className="text-xs text-muted-foreground">AI Office</span>
          </span>
        </Link>
        <SidebarNav pendingApprovals={pendingApprovals ?? 0} pendingReviews={pendingReviews} reviewsOverdue={reviewsOverdue} openCeoTodos={openCeoTodos ?? 0} pendingUploads={pendingUploads ?? 0} />
        <div className="mt-auto grid gap-2 border-t pt-4">
          <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
            <Badge variant={settings.work_mode === "FAST" ? "warning" : "success"}>{settings.work_mode} MODE</Badge>
            <span className="truncate">{email}</span>
          </div>
          <form action={signOut}>
            <button className="flex w-full items-center gap-2 rounded-full px-3 py-2 text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground">
              <LogOutIcon className="size-4" /> 퇴근하기 (로그아웃)
            </button>
          </form>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b-2 bg-card/80 lg:hidden print:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <span className="flex items-center gap-1.5 font-[family-name:var(--font-cute)] text-lg">
              <Critter role="chief_of_staff" status="break" className="size-7" /> {company.name}
            </span>
            <form action={signOut}>
              <button className="text-xs text-muted-foreground">로그아웃</button>
            </form>
          </div>
          <MobileNav />
        </header>
        {!flags.openai ? (
          <div className="border-b bg-amber-50 px-6 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            ⚠️ <b>OPENAI_API_KEY</b> 가 설정되지 않아 AI 업무를 실행할 수 없습니다. <code>.env.local</code> 에 키를 추가한 뒤 서버를 재시작하세요. (README 참고)
          </div>
        ) : null}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
