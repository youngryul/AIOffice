import { z } from "zod";
import { CEO_TODO_PRIORITIES } from "./prompts/ceo-todos";

/**
 * AI 직원 출력 스키마 (OpenAI Structured Output).
 *
 * Structured Output strict mode 규칙:
 *  - 모든 필드는 required → 선택값은 `.nullable()` 로 표현한다.
 *  - 범위 제약(min/max)은 모델에 맡기지 않고 저장 전에 코드에서 clamp 한다 (lib/agents/scoring.ts).
 *  - AI 가 DB ID 를 만들어내지 않도록, 다른 항목은 "입력 목록의 index" 로만 참조한다.
 */

const Score = z.number().describe("0~100 사이 정수 점수");

export const SourceSchema = z.object({
  title: z.string(),
  url: z.string().describe("반드시 실제로 확인한 http(s) URL. 모르면 이 출처를 넣지 마라."),
  publisher: z.string().nullable(),
  published_at: z.string().nullable().describe("YYYY-MM-DD. 모르면 null"),
  source_type: z.enum(["news", "blog", "official", "paper", "community", "product", "video", "other"]),
});
export type SourceOutput = z.infer<typeof SourceSchema>;

export const FindingSchema = z.object({
  title: z.string(),
  summary: z.string().describe("사실만 2~4문장. 과장 금지."),
  category: z.enum(["ai_trend", "vibe_coding", "market", "other"]),
  source_urls: z.array(z.string()).describe("이 Finding 을 뒷받침하는 sources[].url 목록"),
  published_date: z.string().nullable(),
  importance: Score,
  novelty: Score,
  practical_value: Score.describe("실무 활용도"),
  business_potential: Score,
  sns_potential: Score.describe("SNS 콘텐츠 가능성"),
  developer_impact: Score,
  developer_try_worthy: z.boolean().describe("개발자가 직접 사용해볼 가치가 있는가"),
  try_reason: z.string().nullable(),
  is_speculation: z.boolean().describe("출처로 직접 확인되지 않은 추측/해석이면 true"),
});
export type FindingOutput = z.infer<typeof FindingSchema>;

/** 모든 직원 업무 결과의 공통 형태 */
export const WorkOutputSchema = z.object({
  summary: z.string(),
  findings: z.array(FindingSchema),
  sources: z.array(SourceSchema),
  insights: z.array(z.string()),
  recommendations: z.array(z.string()),
  confidence: Score,
  next_actions: z.array(z.string()),
});
export type WorkOutput = z.infer<typeof WorkOutputSchema>;

/** Morning Meeting — 비서실장이 오늘 업무를 배분 */
export const MorningPlanSchema = z.object({
  focus_summary: z.string().describe("오늘 회사가 집중할 주제 요약 (2~3문장)"),
  agenda: z.array(z.string()),
  assignments: z.array(
    z.object({
      employee_index: z.number().describe("입력된 직원 목록의 index"),
      title: z.string(),
      description: z.string(),
      priority: z.enum(["low", "medium", "high", "urgent"]),
      keywords: z.array(z.string()).describe("조사 키워드 3~6개"),
      reason: z.string().describe("이 업무를 고른 이유 (CEO 관심사/어제 트렌드/프로젝트와의 연결)"),
    }),
  ),
});
export type MorningPlan = z.infer<typeof MorningPlanSchema>;

/** Team Review — 팩트체크 + 중복 제거 + 트렌드 묶기 */
export const ReviewOutputSchema = z.object({
  summary: z.string(),
  reviews: z.array(
    z.object({
      finding_index: z.number().describe("입력 Finding 목록의 index"),
      verdict: z.enum(["pass", "reject", "revise"]),
      issues: z.array(
        z.enum(["no_source", "stale_date", "exaggeration", "wrong_number", "duplicate", "unsupported_claim", "off_topic", "none"]),
      ),
      notes: z.string(),
      duplicate_of_index: z.number().nullable().describe("다른 Finding 과 같은 뉴스면 그 index"),
      trend_name: z.string().describe("이 Finding 이 속하는 트렌드 이름 (같은 이슈는 같은 이름)"),
      adjusted_importance: Score,
    }),
  ),
});
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;

/** Business Analyst — 시장 질문 + 사업 기회 */
export const AnalysisOutputSchema = z.object({
  summary: z.string(),
  market_questions: z.object({
    pain_points: z.string().describe("사람들이 무엇을 불편해하고 있는가?"),
    willingness_to_pay: z.string().describe("사람들이 돈을 지불할 가능성이 있는가?"),
    existing_problems: z.string().describe("기존 제품의 문제가 무엇인가?"),
    simpler_solution: z.string().describe("우리가 더 간단하게 만들 수 있는가?"),
  }),
  opportunities: z.array(
    z.object({
      trend_index: z.number().nullable().describe("근거가 된 트렌드 목록의 index"),
      title: z.string(),
      trend: z.string(),
      problem: z.string(),
      target_user: z.string(),
      opportunity: z.string(),
      product_idea: z.string(),
      solution: z.string(),
      market: z.string(),
      revenue_model: z.string(),
      competition: z.string(),
      difficulty: z.enum(["low", "medium", "high"]),
      development_time: z.string(),
      potential_score: Score,
    }),
  ),
  competitor_movements: z.array(z.object({ name: z.string(), movement: z.string(), implication: z.string() })),
  insights: z.array(z.string()),
  confidence: Score,
});
export type AnalysisOutput = z.infer<typeof AnalysisOutputSchema>;

const ContentScoreSchema = z.object({
  trend: z.number().describe("0~20"),
  originality: z.number().describe("0~20"),
  audience_fit: z.number().describe("0~20"),
  save_potential: z.number().describe("0~20"),
  share_potential: z.number().describe("0~20"),
  brand_fit: z.number().describe("0~20"),
});

/** Content Strategist — 하나의 트렌드 → 여러 채널 */
export const ContentOutputSchema = z.object({
  summary: z.string(),
  ideas: z.array(
    z.object({
      trend_index: z.number().nullable(),
      trend: z.string(),
      angle: z.string(),
      platform: z.enum(["instagram", "threads", "blog", "reels"]),
      content_type: z.string().describe("carousel, thread, long-form, short-video 등"),
      title: z.string(),
      hook: z.string(),
      carousel_title: z.string().nullable(),
      slides: z.array(z.string()).describe("Instagram 이면 5장, 아니면 빈 배열"),
      caption: z.string().nullable(),
      cta: z.string().nullable(),
      hashtags: z.array(z.string()),
      image_prompt: z.string().nullable(),
      reels_hook: z.string().nullable(),
      reels_script: z.string().nullable(),
      outline: z.array(z.string()).describe("Blog/Threads 의 본문 구성. 없으면 빈 배열"),
      scores: ContentScoreSchema,
    }),
  ),
});
export type ContentOutput = z.infer<typeof ContentOutputSchema>;

/** Developer — 사업 기회 기술 검토 · MVP 설계 */
export const TECH_VERDICTS = ["build_now", "validate_first", "not_recommended"] as const;
export const TechReviewOutputSchema = z.object({
  summary: z.string().describe("오늘 기술 검토 결과 요약 2~3문장"),
  reviews: z.array(
    z.object({
      opportunity_index: z.number().describe("검토한 사업 기회 목록의 index"),
      verdict: z.enum(TECH_VERDICTS).describe("build_now=바로 MVP 착수 가능, validate_first=수요나 기술을 먼저 검증, not_recommended=지금은 만들지 않는 편이 낫다"),
      verdict_reason: z.string().describe("판단 이유 1~2문장"),
      feasibility_score: Score.describe("기술적 실현 가능성 0~100"),
      recommended_stack: z.array(z.string()).describe("추천 기술 스택 3~6개. '이름 — 고른 이유' 형식"),
      mvp_features: z.array(z.string()).describe("MVP 에 꼭 필요한 기능 3~5개. 나머지는 뺀다"),
      build_steps: z.array(z.string()).describe("개발 순서 3~6단계"),
      estimated_days: z.number().describe("1인 개발자 + AI 코딩 도구 기준 MVP 예상 기간 (일)"),
      technical_risks: z.array(z.string()).describe("기술 위험 · 막히는 지점 1~4개"),
      reusable_tools: z.array(z.string()).describe("활용할 API · 오픈소스 · SaaS. 확신이 없으면 '(확인 필요)' 를 붙인다"),
      first_prototype: z.string().describe("이번 주 안에 만들 수 있는 가장 작은 프로토타입 한 줄"),
    }),
  ),
  confidence: Score,
});
export type TechReviewOutput = z.infer<typeof TechReviewOutputSchema>;

/** Designer — 콘텐츠 디자인 가이드 */
export const DesignOutputSchema = z.object({
  summary: z.string().describe("오늘 디자인 방향 요약 2~3문장"),
  guides: z.array(
    z.object({
      idea_index: z.number().describe("디자인한 콘텐츠 목록의 index"),
      concept: z.string().describe("비주얼 컨셉 한 줄"),
      mood_keywords: z.array(z.string()).describe("무드 키워드 3~5개"),
      color_palette: z
        .array(z.object({ hex: z.string().describe("#RRGGBB"), usage: z.string().describe("배경 / 강조 / 본문 글자 등 용도") }))
        .describe("3~5색"),
      typography: z.string().describe("제목 · 본문 글꼴 느낌, 굵기, 크기 대비"),
      layout: z
        .array(
          z.object({
            section: z.string().describe("예: 슬라이드 1, 장면 1 (0~3초), 썸네일"),
            visual: z.string().describe("화면 구성 · 배치 · 이미지"),
            text: z.string().describe("화면에 들어갈 문구. 기획 원고 기반으로 짧게"),
          }),
        )
        .describe("슬라이드/장면 순서대로"),
      thumbnail_text: z.string().describe("썸네일 · 첫 장 핵심 문구 (15자 내외)"),
      image_prompts: z.array(z.string()).describe("영어 이미지 생성 프롬프트 1~3개"),
      avoid: z.array(z.string()).describe("이 콘텐츠에서 피해야 할 디자인 실수 1~3개"),
    }),
  ),
  confidence: Score,
});
export type DesignOutput = z.infer<typeof DesignOutputSchema>;

/** 직접 만든 직무 — 그날의 결과물 1건 */
export const CustomWorkOutputSchema = z.object({
  summary: z.string().describe("오늘 한 일 요약 2~3문장"),
  deliverable_title: z.string().describe("결과물 제목"),
  deliverable: z.string().describe("결과물 본문. 마크다운 가능. 바로 쓸 수 있을 만큼 구체적으로"),
  key_points: z.array(z.string()).describe("CEO 가 알아야 할 핵심 3~5개"),
  next_actions: z.array(z.string()).describe("다음에 할 일 1~3개"),
  ceo_needs: z.string().describe("CEO 의 결정 · 도움이 필요한 것. 없으면 빈 문자열"),
  confidence: Score,
});
export type CustomWorkOutput = z.infer<typeof CustomWorkOutputSchema>;

/** Meeting — 참가자 1명의 발언 */
export const MeetingTurnSchema = z.object({
  opinion: z.string().describe("자신의 조사/분석 결과에 근거한 의견 (3~5문장)"),
  key_points: z.array(z.string()),
  responses: z.array(
    z.object({
      participant_index: z.number().describe("반응하는 다른 참가자의 index"),
      stance: z.enum(["agree", "disagree", "supplement"]),
      comment: z.string(),
    }),
  ),
});
export type MeetingTurn = z.infer<typeof MeetingTurnSchema>;

/** Meeting — Coordinator 의 회의록 */
export const MeetingMinutesSchema = z.object({
  discussion: z.string(),
  arguments: z.array(z.object({ participant_index: z.number(), argument: z.string() })),
  consensus: z.string(),
  disagreements: z.array(z.string()),
  decision: z.string(),
  action_items: z.array(z.object({ owner_index: z.number().nullable(), item: z.string() })),
  ceo_approval_required: z.boolean(),
});
export type MeetingMinutesOutput = z.infer<typeof MeetingMinutesSchema>;

/** Executive Summary — 비서실장의 CEO 보고 */
export const ExecutiveSummarySchema = z.object({
  title: z.string(),
  executive_summary: z.string().describe("CEO 가 1분 안에 읽을 수 있는 요약 (5문장 이내)"),
  things_to_try: z.array(
    z.object({ trend_index: z.number().nullable(), title: z.string(), why: z.string(), how: z.string() }),
  ),
  approvals: z.array(
    z.object({
      title: z.string(),
      type: z.enum(["research", "opportunity", "content", "strategy", "project", "other"]),
      ref_kind: z.enum(["trend", "opportunity", "content", "none"]),
      ref_index: z.number().nullable(),
      summary: z.string(),
      reason: z.string(),
      impact: z.string(),
      recommendation: z.string(),
      alternatives: z.array(z.string()),
      cost: z.string(),
    }),
  ),
  important_decisions: z.array(z.string()),
});
export type ExecutiveSummaryOutput = z.infer<typeof ExecutiveSummarySchema>;

/** CEO 피드백 → 회사 기억 요약 */
export const MemorySummarySchema = z.object({
  category: z.enum([
    "ceo_preferences",
    "brand_identity",
    "content_strategy",
    "rejected_ideas",
    "approved_ideas",
    "best_content",
    "bad_content",
    "past_decisions",
  ]),
  lesson: z.string().describe("향후 AI 판단에 반영할 한 문장 교훈"),
});
export type MemorySummary = z.infer<typeof MemorySummarySchema>;

/** 주간 성과 면담 — 직원의 한 마디 */
export const REVIEW_EMOTIONS = ["neutral", "happy", "proud", "nervous", "thoughtful", "determined", "apologetic"] as const;
export const PerformanceReviewReplySchema = z.object({
  reply: z.string().describe("CEO 에게 하는 말. 존댓말 구어체 2~5문장. 목록·마크다운·보고서 형식 금지."),
  emotion: z.enum(REVIEW_EMOTIONS).describe("이 말을 할 때의 표정"),
});
export type PerformanceReviewReply = z.infer<typeof PerformanceReviewReplySchema>;

/** 주간 성과 면담 — 면담 결과 정리 (잘한 점 / 보완점 / 다음 주 실행 항목) */
export const PerformanceReviewSummarySchema = z.object({
  summary: z.string().describe("면담 전체 요약 2~3문장. 3인칭, 객관적으로"),
  strengths: z.array(z.string()).describe("이번 주 잘한 점 1~3개. 성과 데이터나 대화 근거를 함께 쓴다"),
  improvements: z.array(z.string()).describe("보완할 점 1~3개. 원인까지 쓴다"),
  action_items: z.array(z.string()).describe("다음 주 실행 항목 2~4개. 다음 면담에서 지켰는지 확인할 수 있는 구체적 행동"),
  growth_goal: z.string().describe("다음 주 성장 목표 한 줄"),
  coaching_note: z
    .string()
    .describe("다음 주 이 직원의 모든 업무 지시에 덧붙일 개선 지침. 명령형 3~5줄, 줄바꿈으로 구분. 면담에서 합의한 내용만"),
  employee_commitment: z.string().describe("직원 본인의 1인칭 다짐 한두 문장"),
  suggested_rating: z.number().describe("CEO 평가 제안. 1~5 정수"),
  ceo_requests: z
    .array(
      z.object({
        title: z.string().describe("CEO 가 직접 할 일 한 줄. '~하기' 형태로 구체적으로 (예: 'Tavily API 키 등록하기')"),
        detail: z.string().describe("직원이 왜 요청했는지, 해결되면 무엇이 좋아지는지 1~2문장. 대화에 나온 구체적 내용 포함"),
        priority: z.enum(CEO_TODO_PRIORITIES).describe("high=업무가 막혀 있음, normal=있으면 크게 도움, low=여유 있을 때"),
        existing_index: z.number().describe("'현재 CEO 할 일 목록'에 같은 일이 이미 있으면 그 번호(1부터). 새 일이면 0"),
      }),
    )
    .describe("면담에서 직원이 CEO 에게 직접 해 달라고 요청한 일 0~3개 (권한·예산·결정·자료 제공·외부 연락 등). 직원 스스로 할 수 있는 일은 제외. 없으면 빈 배열"),
});
export type PerformanceReviewSummary = z.infer<typeof PerformanceReviewSummarySchema>;

/**
 * 주간 성과 보고서(슬라이드) — 직원이 쓰는 글.
 * 숫자 · 차트는 코드가 DB 로 그리므로 여기에는 숫자를 새로 만들지 않고, 데이터에 있는 숫자만 인용한다.
 */
export const ReviewReportNarrativeSchema = z.object({
  headline: z.string().describe("표지 제목 한 줄 (20자 내외). 이번 주를 한마디로"),
  summary: z.string().describe("이번 주 요약 2문장. 데이터에 있는 숫자만 인용"),
  numbers_comment: z.string().describe("'숫자로 본 이번 주' 장의 해석 1~2문장 (요일별 완료 · 비용 흐름에서 눈에 띄는 점)"),
  metrics_comment: z.string().describe("'성과 지표' 장의 해석 1~2문장 (지난 면담 대비 오르거나 내린 지표와 이유)"),
  highlights: z
    .array(
      z.object({
        deliverable_index: z.number().describe("결과물 목록의 번호 (0부터)"),
        why: z.string().describe("이 결과물이 회사에 왜 의미 있는지 한 문장"),
      }),
    )
    .describe("대표 결과물 0~3개. 결과물이 없으면 빈 배열"),
  wins: z.array(z.object({ title: z.string().describe("잘한 점 한 줄"), evidence: z.string().describe("근거가 되는 데이터 한 줄") })).describe("잘한 점 1~3개"),
  blockers: z.array(z.object({ title: z.string().describe("막힌 점 · 아쉬운 점 한 줄"), cause: z.string().describe("원인 한 줄") })).describe("막힌 점 0~3개"),
  next_week: z.array(z.string()).describe("다음 주 계획 2~4개. 실제 업무에서 바꿀 행동으로 구체적으로"),
  ask_ceo: z.string().describe("CEO 에게 바라는 것 한 문장 (권한 · 자료 · 결정 등). 없으면 빈 문자열"),
});
export type ReviewReportNarrative = z.infer<typeof ReviewReportNarrativeSchema>;

/** 아침 브리핑 — 비서실장이 CEO 의 오늘 지시를 접수하며 직원별 적용 포인트로 풀어 준다 */
export const CeoDirectiveAckSchema = z.object({
  reply: z.string().describe("CEO 에게 하는 접수 답변. 존댓말 구어체 1~3문장. 목록·마크다운 금지"),
  notes: z
    .array(
      z.object({
        employee_index: z.number().describe("직원 목록의 번호"),
        note: z.string().describe("이 지시가 그 직원의 오늘 업무에 어떻게 적용되는지 한 줄 (40자 안팎, 구체적 행동)"),
      }),
    )
    .describe("직원 목록의 모든 직원에게 정확히 1개씩"),
});
export type CeoDirectiveAck = z.infer<typeof CeoDirectiveAckSchema>;

/** 직원 톡방 — 직원이 스스로 단톡방이 필요한지 판단하고 만든다 */
export const ChatRoomProposalSchema = z.object({
  need_room: z.boolean().describe("오늘 업무를 위해 동료와 따로 이야기할 단톡방이 꼭 필요하면 true. 혼자 할 수 있으면 false"),
  title: z.string().describe("방 이름 (15자 내외, 예: '리서치→콘텐츠 연결'). need_room 이 false 면 빈 문자열"),
  purpose: z.string().describe("이 방에서 정할 것 한 문장. need_room 이 false 면 빈 문자열"),
  invite_indexes: z.array(z.number()).describe("초대할 동료 번호 1~3명 (동료 목록의 번호). need_room 이 false 면 빈 배열"),
  first_message: z.string().describe("방을 열며 하는 첫 메시지. 메신저 말투 1~3문장. need_room 이 false 면 빈 문자열"),
});
export type ChatRoomProposal = z.infer<typeof ChatRoomProposalSchema>;

/** 직원 톡방 — 한 사람의 메시지 */
export const ChatTurnSchema = z.object({
  message: z.string().describe("단톡방에 보낼 메시지. 동료에게 하는 메신저 말투 존댓말 1~3문장. 목록 · 마크다운 금지"),
  ready_to_wrap_up: z.boolean().describe("이 방에서 정할 것이 충분히 정해졌으면 true"),
});
export type ChatTurn = z.infer<typeof ChatTurnSchema>;

/** 직원 톡방 — 방을 만든 직원이 대화를 마무리하며 정리 */
export const ChatConclusionSchema = z.object({
  summary: z.string().describe("대화에서 정한 결론 1~2문장. 대화에 없던 내용은 쓰지 않는다"),
  closing_message: z.string().describe("방에 남기는 마무리 메시지 1문장 (메신저 말투)"),
  action_items: z
    .array(
      z.object({
        member_index: z.number().describe("참여자 목록의 번호"),
        task: z.string().describe("그 사람이 오늘 남은 업무에서 할 일 한 줄"),
      }),
    )
    .describe("참여자별 할 일 0~4개"),
});
export type ChatConclusion = z.infer<typeof ChatConclusionSchema>;

/** 야근 — 퇴근 시간에 남은 일을 보고 야근할지 스스로 판단 */
export const OvertimeDecisionSchema = z.object({
  stay_late: z.boolean().describe("남은 일 중 오늘 꼭 끝내야 할 것이 있으면 true (야근). 내일 해도 되면 false (정시 퇴근)"),
  item_indexes: z.array(z.number()).describe("야근해서 할 남은 일 번호 (남은 일 목록의 번호, 급한 순서로 최대 2개). stay_late 가 false 면 빈 배열"),
  reason: z.string().describe("야근하는 이유 또는 정시 퇴근하는 이유 한 문장 (CEO 에게 보이는 말)"),
});
export type OvertimeDecision = z.infer<typeof OvertimeDecisionSchema>;

/** 야근 — 남은 일 하나를 처리한 결과 */
export const OvertimeWorkSchema = z.object({
  result_title: z.string().describe("결과물 제목"),
  summary: z.string().describe("무엇을 했는지 1~2문장"),
  result: z.string().describe("실제 결과물 본문 (CEO 가 바로 읽을 수 있게, 마크다운 가능). 없는 사실 · 숫자는 지어내지 않는다"),
  completed: z.boolean().describe("이 일을 끝냈으면 true. 자료 · 권한이 부족해 다 못 했으면 false"),
  remaining: z.string().describe("다 못 했다면 내일 이어서 할 것 한 문장. 끝냈으면 빈 문자열"),
});
export type OvertimeWork = z.infer<typeof OvertimeWorkSchema>;

/** 점심 사담 — 한 사람의 메시지 + 지금 대화가 어떻게 느껴지는지 */
export const SmallTalkTurnSchema = z.object({
  message: z.string().describe("사담 톡방에 보낼 메시지. 내 성격대로 편한 메신저 말투 1~2문장. 목록 · 마크다운 금지"),
  vibe: z.enum(["good", "neutral", "awkward"]).describe("지금까지 이 대화와 상대들이 나에게 어떻게 느껴지는지: 즐거움 good / 그냥 그럼 neutral / 불편 · 어색 awkward"),
});
export type SmallTalkTurn = z.infer<typeof SmallTalkTurnSchema>;

/** 주간 인사 보고서 — 인사팀장이 쓰고, 제안은 CEO 결재로 올라간다 */
export const HrReportSchema = z.object({
  summary: z.string().describe("이번 주 직원 상태 총평 2~4문장. 기록에 있는 숫자 · 사실만 근거로 쓴다"),
  proposals: z
    .array(
      z.object({
        kind: z.enum(["leave", "event"]).describe("leave: 한 직원에게 연차 1일 / event: 회사 행사"),
        employee_index: z.number().describe("leave 면 직원 목록 번호, event 면 -1"),
        event_kind: z.enum(["dinner", "quiz", "workshop", "mvp", "none"]).describe("event 면 행사 종류, leave 면 none"),
        title: z.string().describe("결재 안건 제목 (25자 내외)"),
        reason: z.string().describe("왜 필요한지 근거 1~2문장 (CEO 에게 보이는 말)"),
      }),
    )
    .describe("CEO 에게 올릴 제안 0~3개. 꼭 필요할 때만"),
});
export type HrReport = z.infer<typeof HrReportSchema>;

/** 인사팀 면담 (승진 심사 면담 · 고충 면담) — 인사팀장이 면담 기록을 남긴다 */
export const HrInterviewSchema = z.object({
  dialogue: z
    .array(
      z.object({
        speaker: z.enum(["hr", "employee"]).describe("hr: 인사팀장 / employee: 면담 대상 직원"),
        text: z.string().describe("한두 문장의 말. 각자의 성격과 컨디션에 맞는 말투"),
      }),
    )
    .describe("면담 대화 4~8마디. 인사팀장이 먼저 말을 꺼낸다"),
  summary: z.string().describe("면담 요약 1~2문장 (기록에 있는 사실 + 직원이 한 말)"),
  concern: z.string().describe("직원이 털어놓은 고민 · 요청 한 줄. 없으면 빈 문자열"),
  hr_opinion: z.string().describe("CEO 에게 전하는 인사팀 의견 1~2문장"),
  recommendation: z
    .enum(["promote", "hold", "support"])
    .describe("승진 면담이면 promote(추천) 또는 hold(신중 검토), 고충 면담이면 support"),
});
export type HrInterview = z.infer<typeof HrInterviewSchema>;
