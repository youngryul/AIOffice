import type {
  ApprovalStatus,
  ContentStatus,
  EmployeeStatus,
  MemoryCategory,
  OpportunityStatus,
  Platform,
  TaskStatus,
  TrendCategory,
  WorkflowStage,
} from "@/lib/types/domain";
import type { CeoTodoPriority, CeoTodoStatus } from "@/lib/agents/prompts/ceo-todos";

/** UI 표시용 라벨 (클라이언트/서버 공용) */

export const EMPLOYEE_STATUS_META: Record<EmployeeStatus, { emoji: string; label: string; tone: string }> = {
  working: { emoji: "🟢", label: "업무중", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  researching: { emoji: "🔍", label: "조사중", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  writing: { emoji: "✍️", label: "보고서 작성중", tone: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300" },
  meeting: { emoji: "💬", label: "회의중", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  approving: { emoji: "📨", label: "결재중", tone: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300" },
  break: { emoji: "☕", label: "휴식", tone: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300" },
  overtime: { emoji: "🌙", label: "야근중", tone: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300" },
  leave: { emoji: "🏖️", label: "연차", tone: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300" },
  offline: { emoji: "⚪", label: "퇴근", tone: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" },
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: "대기",
  WORKING: "진행중",
  REVIEW: "검토중",
  MEETING: "회의",
  APPROVAL: "결재 대기",
  APPROVED: "승인",
  REJECTED: "반려",
  DONE: "완료",
  FAILED: "실패",
};

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  PENDING: "결재 대기",
  APPROVED: "승인",
  REJECTED: "반려",
  MORE_RESEARCH: "추가 조사",
  REVISION: "수정 요청",
  ON_HOLD: "보류",
};

export const OPPORTUNITY_STATUS_LABELS: Record<OpportunityStatus, string> = {
  IDEA: "아이디어",
  RESEARCHING: "조사 중",
  VALIDATING: "검증 중",
  BUILD: "개발 중",
  LAUNCHED: "출시",
  ARCHIVED: "보관",
};

export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = {
  IDEA: "아이디어",
  WRITING: "작성 중",
  DESIGN: "디자인",
  CEO_REVIEW: "CEO 검토",
  SCHEDULED: "발행 예약",
  PUBLISHED: "발행 완료",
};

export const PLATFORM_LABELS: Record<Platform, string> = {
  instagram: "Instagram",
  threads: "Threads",
  blog: "Blog",
  reels: "Reels",
};

export const TREND_CATEGORY_LABELS: Record<TrendCategory, string> = {
  ai_trend: "AI Trend",
  vibe_coding: "Vibe Coding",
  market: "Market",
  other: "Other",
};

export const STAGE_LABELS: Record<WorkflowStage, string> = {
  morning_meeting: "아침 회의",
  research: "자료 조사",
  team_review: "팀 검토 · 팩트체크",
  team_chat: "직원 톡방",
  small_talk: "점심 사담",
  analysis: "사업 분석",
  content: "콘텐츠 기획",
  build_design: "개발 · 디자인 · 전문 직무",
  executive_meeting: "임원 회의",
  executive_summary: "CEO 보고",
  overtime: "야근",
  company_event: "회사 행사",
  hr_review: "인사 정리",
  done: "퇴근",
};

export const MEMORY_LABELS: Record<MemoryCategory, string> = {
  ceo_preferences: "CEO 선호",
  brand_identity: "브랜드 정체성",
  content_strategy: "콘텐츠 전략",
  rejected_ideas: "반려된 아이디어",
  approved_ideas: "승인된 아이디어",
  best_content: "성과 좋은 콘텐츠",
  bad_content: "성과 나쁜 콘텐츠",
  current_projects: "진행 중 프로젝트",
  business_interests: "사업 관심사",
  research_interests: "리서치 관심사",
  past_decisions: "과거 결정",
};

/**
 * 성과 면담 키(week_start 컬럼) → 표시 이름.
 * 월간 면담은 그 달 1일(YYYY-MM-01)을 키로 쓴다 → "12월 면담". 월간으로 바뀌기 전 주간 면담(월요일 키)은 "11월 24일 주간".
 */
export function reviewKeyLabel(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m) return key;
  return d === 1 ? `${y}년 ${m}월 면담` : `${m}월 ${d}일 주간 면담`;
}

/** 월간 면담 키 → 돌아보는 달 이름 ("2026-12-01" → "11월") */
export function reviewedMonthLabel(key: string): string {
  const [, m] = key.split("-").map(Number);
  return `${m === 1 ? 12 : m - 1}월`;
}

/** 성과 면담 — 직원 표정 */
export const REVIEW_EMOTION_META: Record<string, { emoji: string; label: string }> = {
  neutral: { emoji: "🙂", label: "담담" },
  happy: { emoji: "😄", label: "기쁨" },
  proud: { emoji: "😊", label: "뿌듯" },
  nervous: { emoji: "😅", label: "긴장" },
  thoughtful: { emoji: "🤔", label: "고민" },
  determined: { emoji: "💪", label: "다짐" },
  apologetic: { emoji: "🙇", label: "반성" },
};

/** 성과 면담 — 진행 상태 (applied = 면담 완료 + 성장 계획까지 반영) */
export type ReviewProgress = "not_started" | "in_progress" | "completed" | "applied";
export const REVIEW_PROGRESS_META: Record<ReviewProgress, { label: string; variant: "outline" | "warning" | "secondary" | "success" }> = {
  not_started: { label: "면담 전", variant: "outline" },
  in_progress: { label: "면담 중", variant: "warning" },
  completed: { label: "반영 대기", variant: "secondary" },
  applied: { label: "성장 계획 반영", variant: "success" },
};

export function reviewProgress(review: { status: string; applied_at: string | null } | null | undefined): ReviewProgress {
  if (!review) return "not_started";
  if (review.status === "in_progress") return "in_progress";
  return review.applied_at ? "applied" : "completed";
}

/** CEO 할 일 — 상태 / 우선순위 */
export const CEO_TODO_STATUS_META: Record<CeoTodoStatus, { label: string; variant: "warning" | "success" | "secondary" }> = {
  open: { label: "할 일", variant: "warning" },
  done: { label: "완료", variant: "success" },
  dismissed: { label: "진행 안 함", variant: "secondary" },
};

export const CEO_TODO_PRIORITY_META: Record<CeoTodoPriority, { label: string; variant: "danger" | "outline" | "secondary" }> = {
  high: { label: "급함", variant: "danger" },
  normal: { label: "보통", variant: "outline" },
  low: { label: "여유", variant: "secondary" },
};
