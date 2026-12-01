/**
 * 직접 만든 직무 (role = 'custom') — 정의는 직원 행의 custom_role(jsonb)에 있다.
 * 순수 함수: 서버 · 클라이언트 · 테스트 어디서나 쓴다.
 */
import { z } from "zod";
import { DEPARTMENTS, type Department, type RoleKey } from "@/lib/types/domain";
import { ROLE_CATALOG } from "./roles";

export interface CustomRoleDef {
  /** 직무명 (예: 마케터, 영업 담당, 재무 분석가) */
  title: string;
  /** 이 직무가 회사에서 하는 일 */
  description: string;
  /** 주요 업무 목록 */
  duties: string[];
  /** 매일 만들 결과물 (예: "오늘 콘텐츠를 홍보할 광고 문구 3안과 타깃 설정") */
  deliverable: string;
  /** 업무에 웹 검색을 쓸지 (직급이 허용할 때만 실제로 붙는다) */
  web_search: boolean;
}

/** 채용 화면에서 고를 수 있는 아바타 (직접 만든 직무는 곰 캐릭터 + 이 이모지 배지) */
export const CUSTOM_ROLE_EMOJIS = ["🐻", "📣", "💰", "🤝", "⚖️", "📈", "🧾", "🎧", "🌍", "🧪", "📦", "🎓"] as const;

/** 채용 화면의 "눌러서 채우기" 예시 직무 */
export const CUSTOM_ROLE_EXAMPLES: (CustomRoleDef & { department: Department; avatar: string })[] = [
  {
    title: "마케터",
    description: "우리가 만든 콘텐츠와 제품을 더 많은 사람에게 알릴 방법을 찾고, 채널별 홍보 계획을 세운다",
    duties: ["채널별 홍보 문구 작성", "게시 채널 · 시간 추천", "반응 좋은 콘텐츠 패턴 분석"],
    deliverable: "오늘 기획된 콘텐츠를 홍보할 문구 3안과 올릴 채널 · 시간 제안",
    web_search: false,
    department: "operations",
    avatar: "📣",
  },
  {
    title: "영업 · 제휴 담당",
    description: "사업 기회를 실제 고객과 파트너로 연결할 방법을 찾는다",
    duties: ["잠재 고객 · 파트너 유형 정리", "첫 연락 메시지 초안", "제휴 조건 아이디어"],
    deliverable: "오늘 사업 기회 중 하나에 대한 잠재 고객 유형 3개와 첫 연락 메시지 초안",
    web_search: true,
    department: "operations",
    avatar: "🤝",
  },
  {
    title: "재무 분석가",
    description: "AI 비용과 사업 기회의 수익성을 숫자로 점검한다",
    duties: ["AI 비용 추이 점검", "사업 기회 수익 모델 계산", "가격 정책 제안"],
    deliverable: "오늘 사업 기회 1건의 예상 비용 · 가격 · 손익분기 간단 계산표",
    web_search: false,
    department: "strategy",
    avatar: "💰",
  },
  {
    title: "고객 지원 (CS) 기획자",
    description: "사용자가 겪을 문제를 미리 예상하고 FAQ와 응대 방법을 만든다",
    duties: ["예상 질문 정리", "FAQ 작성", "응대 톤 가이드"],
    deliverable: "오늘 다룬 제품 · 콘텐츠에 대해 예상 질문 5개와 답변 초안",
    web_search: false,
    department: "quality",
    avatar: "🎧",
  },
];

/** 직접 만든 직무가 들어갈 수 있는 부서 (CEO실 제외) */
export const CUSTOM_ROLE_DEPARTMENTS = DEPARTMENTS.filter((d): d is Exclude<Department, "executive"> => d !== "executive");

/** "주요 업무" 입력(줄바꿈 · 쉼표 구분) → 목록 */
export function splitDuties(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.replace(/^[\s\-•·*]+/, "").trim())
    .filter(Boolean)
    .map((s) => s.slice(0, 80))
    .slice(0, 8);
}

export const CustomRoleInputSchema = z.object({
  title: z.string().trim().min(1, "직무명을 입력하세요.").max(40, "직무명은 40자 이내로 입력하세요."),
  description: z.string().trim().min(1, "이 직무가 하는 일을 입력하세요.").max(500, "하는 일은 500자 이내로 입력하세요."),
  duties: z.string().max(1000).transform(splitDuties),
  deliverable: z.string().trim().min(1, "매일 만들 결과물을 입력하세요.").max(300, "결과물은 300자 이내로 입력하세요."),
  web_search: z.boolean(),
});

/** FormData(custom_title, custom_description, ...) → 직무 정의 */
export function parseCustomRoleForm(formData: FormData): { ok: true; def: CustomRoleDef } | { ok: false; error: string } {
  const parsed = CustomRoleInputSchema.safeParse({
    title: formData.get("custom_title") ?? "",
    description: formData.get("custom_description") ?? "",
    duties: formData.get("custom_duties") ?? "",
    deliverable: formData.get("custom_deliverable") ?? "",
    web_search: formData.get("custom_web_search") === "on",
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "직무 정의를 확인하세요." };
  return { ok: true, def: parsed.data };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** DB jsonb → 직무 정의 (형식이 다르면 null) */
export function parseCustomRole(json: unknown): CustomRoleDef | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const j = json as Record<string, unknown>;
  const title = str(j.title, 40);
  if (!title) return null;
  return {
    title,
    description: str(j.description, 500),
    duties: Array.isArray(j.duties) ? splitDuties(j.duties.filter((d): d is string => typeof d === "string").join("\n")) : [],
    deliverable: str(j.deliverable, 300),
    web_search: j.web_search === true,
  };
}

interface RoleHolder {
  role: string;
  custom_role?: unknown;
}

/** 화면 · 프롬프트에 쓰는 직무명. 직접 만든 직무면 CEO 가 정한 이름 */
export function roleTitleOf(e: RoleHolder): string {
  if (e.role === "custom") return parseCustomRole(e.custom_role)?.title ?? ROLE_CATALOG.custom.title;
  return ROLE_CATALOG[e.role as RoleKey]?.title ?? e.role;
}

export function roleDescriptionOf(e: RoleHolder): string {
  if (e.role === "custom") return parseCustomRole(e.custom_role)?.description || ROLE_CATALOG.custom.description;
  return ROLE_CATALOG[e.role as RoleKey]?.description ?? "";
}

/** 비서실장이 아침 회의에서 업무를 나눌 때 보는 직무 설명 한 줄 */
export function customRoleSummary(def: CustomRoleDef): string {
  return [`직무: ${def.description}`, def.duties.length ? `주요 업무: ${def.duties.join(", ")}` : null, `매일 결과물: ${def.deliverable}`].filter(Boolean).join(" / ");
}

/** 직원 시스템 프롬프트의 [역할] 블록 */
export function customRolePrompt(def: CustomRoleDef): string {
  return [
    `너의 직무는 "${def.title}" 이다 (CEO 가 직접 정의한 직무).`,
    `하는 일: ${def.description}`,
    def.duties.length ? `주요 업무:\n${def.duties.map((d) => `- ${d}`).join("\n")}` : null,
    `매일 만들 결과물: ${def.deliverable}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export interface CustomWorkView {
  summary: string;
  deliverable_title: string;
  deliverable: string;
  key_points: string[];
  next_actions: string[];
  ceo_needs: string;
}

/** task_results.output(jsonb) → 화면에 보여 줄 결과물 (형식이 다르면 null) */
export function parseCustomWork(json: unknown): CustomWorkView | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const j = json as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
  const deliverable = str(j.deliverable, 20_000);
  if (!deliverable) return null;
  return {
    summary: str(j.summary, 2000),
    deliverable_title: str(j.deliverable_title, 200) || "오늘의 결과물",
    deliverable,
    key_points: list(j.key_points),
    next_actions: list(j.next_actions),
    ceo_needs: str(j.ceo_needs, 1000),
  };
}
