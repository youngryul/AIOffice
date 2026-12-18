"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2Icon,
  CalendarDaysIcon,
  CheckSquareIcon,
  ClipboardListIcon,
  FileSearchIcon,
  FileTextIcon,
  FolderKanbanIcon,
  HeartHandshakeIcon,
  LayoutDashboardIcon,
  LightbulbIcon,
  ListTodoIcon,
  MessageCircleHeartIcon,
  MessageSquareMoreIcon,
  MessagesSquareIcon,
  PenLineIcon,
  RadarIcon,
  SettingsIcon,
  UsersIcon,
  NotebookTabsIcon,
  UploadIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "대시보드", icon: LayoutDashboardIcon },
  { href: "/office", label: "오피스", icon: Building2Icon },
  { href: "/report", label: "일일 보고서", icon: FileTextIcon },
  { href: "/approvals", label: "CEO 결재", icon: CheckSquareIcon, badgeKey: "approvals" as const },
  { href: "/ceo-todos", label: "CEO 할 일", icon: ClipboardListIcon, badgeKey: "ceoTodos" as const },
  { href: "/uploads", label: "업로드 대기함", icon: UploadIcon, badgeKey: "uploads" as const },
  { href: "/employees", label: "직원", icon: UsersIcon },
  { href: "/reviews", label: "성과 면담", icon: MessageCircleHeartIcon, badgeKey: "reviews" as const },
  { href: "/hr", label: "인사팀", icon: HeartHandshakeIcon },
  { href: "/chats", label: "직원 톡방", icon: MessageSquareMoreIcon },
  { href: "/tasks", label: "업무", icon: ListTodoIcon },
  { href: "/research", label: "리서치", icon: FileSearchIcon },
  { href: "/trends", label: "트렌드 레이더", icon: RadarIcon },
  { href: "/opportunities", label: "사업 기회", icon: LightbulbIcon },
  { href: "/content", label: "콘텐츠 공장", icon: PenLineIcon },
  { href: "/content/calendar", label: "콘텐츠 캘린더", icon: CalendarDaysIcon },
  { href: "/meetings", label: "회의", icon: MessagesSquareIcon },
  { href: "/projects", label: "프로젝트", icon: FolderKanbanIcon },
  { href: "/notion", label: "노션", icon: NotebookTabsIcon },
  { href: "/settings", label: "설정", icon: SettingsIcon },
];

export function SidebarNav({
  pendingApprovals,
  pendingReviews = 0,
  reviewsOverdue = false,
  openCeoTodos = 0,
  pendingUploads = 0,
}: {
  pendingApprovals: number;
  pendingReviews?: number;
  reviewsOverdue?: boolean;
  openCeoTodos?: number;
  pendingUploads?: number;
}) {
  const pathname = usePathname();
  const activeHref = NAV.map((n) => n.href)
    .filter((h) => pathname === h || pathname.startsWith(`${h}/`))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <nav className="grid gap-0.5" aria-label="주 메뉴">
      {NAV.map((item) => {
        const active = item.href === activeHref;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-full border-2 px-3 py-1.5 text-sm transition-colors",
              active
                ? "border-[var(--primary-shadow)]/40 bg-accent font-medium text-accent-foreground shadow-[0_2px_0_var(--border-strong)]"
                : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <item.icon className="size-4" />
            <span className="flex-1">{item.label}</span>
            {item.badgeKey === "approvals" && pendingApprovals > 0 ? (
              <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-semibold text-white">{pendingApprovals}</span>
            ) : null}
            {item.badgeKey === "ceoTodos" && openCeoTodos > 0 ? (
              <span className="rounded-full bg-sky-500 px-1.5 text-[10px] font-semibold text-white" title={`직원들이 요청한 CEO 할 일 ${openCeoTodos}건`}>
                {openCeoTodos}
              </span>
            ) : null}
            {item.badgeKey === "uploads" && pendingUploads > 0 ? (
              <span className="rounded-full bg-violet-500 px-1.5 text-[10px] font-semibold text-white" title={`아직 올리지 않은 콘텐츠 ${pendingUploads}건`}>
                {pendingUploads}
              </span>
            ) : null}
            {item.badgeKey === "reviews" && pendingReviews > 0 ? (
              <span
                className={cn("rounded-full px-1.5 text-[10px] font-semibold text-white", reviewsOverdue ? "bg-rose-500" : "bg-amber-500")}
                title={reviewsOverdue ? `1일에 못 한 면담 ${pendingReviews}명 — 오늘 진행할 수 있어요` : `이번 달 면담 ${pendingReviews}명 남음`}
              >
                {pendingReviews}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto px-4 pb-3 lg:hidden" aria-label="모바일 메뉴">
      {NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={cn(
            "shrink-0 rounded-full border-2 px-3 py-1 text-xs",
            pathname === item.href ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

