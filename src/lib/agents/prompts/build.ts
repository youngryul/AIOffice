/**
 * 개발 · 디자인 단계 프롬프트 (순수 함수).
 *  - 개발자: 오늘(또는 CEO 가 개발 단계로 올린) 사업 기회 → 기술 검토 · MVP 설계
 *  - 디자이너: 오늘 기획된 콘텐츠 → 바로 제작할 수 있는 디자인 가이드
 */

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export interface TechReviewTarget {
  title: string;
  status: string;
  problem: string | null;
  solution: string | null;
  product_idea: string | null;
  target_user: string | null;
  business_model: string | null;
  difficulty: string;
  development_time: string | null;
}

export function techReviewPrompt(params: { opportunities: TechReviewTarget[] }): string {
  const list = params.opportunities
    .map((o, i) =>
      [
        `[${i}] ${o.title}${o.status === "BUILD" ? " (CEO 가 개발 단계로 올림)" : ""}`,
        `  - 문제: ${clip(o.problem, 300)}`,
        `  - 해법: ${clip(o.solution, 300)}`,
        `  - 제품 아이디어: ${clip(o.product_idea, 400)}`,
        `  - 타깃: ${clip(o.target_user, 150)} · 수익 모델: ${clip(o.business_model, 150)}`,
        `  - 분석가 추정: 난이도 ${o.difficulty}, 개발 기간 ${o.development_time ?? "미정"}`,
      ].join("\n"),
    )
    .join("\n\n");
  return `
사업기회 분석가가 제안한 사업 기회를 개발자 관점에서 검토한다.

### 검토할 사업 기회 (opportunity_index 로 참조)
${list}

지시:
1. 목록의 모든 사업 기회를 하나씩 검토한다 (opportunity_index 를 정확히 쓴다).
2. verdict 는 냉정하게 정한다. 기술적으로 가능해도 MVP 가 4주를 넘거나 핵심 데이터·API 를 확보할 수 없으면 build_now 가 아니다.
3. mvp_features 는 "이게 없으면 제품이 아니다" 인 기능만 넣는다.
4. estimated_days 는 분석가 추정과 달라도 된다. 다르면 verdict_reason 에 이유를 쓴다.
5. first_prototype 은 이번 주 안에 CEO 가 직접 눌러볼 수 있는 결과물로 쓴다 (예: "검색어를 넣으면 요약 카드 3장을 보여주는 웹 페이지 1장").
`;
}

export interface DesignTarget {
  title: string;
  platform: string;
  hook: string | null;
  angle: string | null;
  body: {
    carousel_title?: string | null;
    slides?: string[];
    caption?: string | null;
    image_prompt?: string | null;
    reels_hook?: string | null;
    reels_script?: string | null;
    outline?: string[];
  };
}

function formatDesignTarget(c: DesignTarget, i: number): string {
  const b = c.body;
  const lines = [`[${i}] (${c.platform}) ${c.title}`];
  if (c.hook) lines.push(`  - Hook: ${clip(c.hook, 150)}`);
  if (c.angle) lines.push(`  - Angle: ${clip(c.angle, 150)}`);
  if (b.carousel_title) lines.push(`  - 캐러셀 제목: ${clip(b.carousel_title, 100)}`);
  if (b.slides?.length) lines.push(`  - 슬라이드 원고:\n${b.slides.slice(0, 10).map((s, n) => `    ${n + 1}. ${clip(s, 200)}`).join("\n")}`);
  if (b.reels_hook) lines.push(`  - 릴스 훅: ${clip(b.reels_hook, 150)}`);
  if (b.reels_script) lines.push(`  - 릴스 대본: ${clip(b.reels_script, 600)}`);
  if (b.outline?.length) lines.push(`  - 개요: ${b.outline.slice(0, 8).map((o) => clip(o, 80)).join(" / ")}`);
  if (b.image_prompt) lines.push(`  - 기획자의 이미지 아이디어: ${clip(b.image_prompt, 200)}`);
  return lines.join("\n");
}

export function designPrompt(params: { ideas: DesignTarget[]; brandTopics: string[] }): string {
  return `
콘텐츠 기획자가 오늘 기획한 콘텐츠에 디자인 가이드를 붙인다.

### 브랜드 주제
${params.brandTopics.join(", ") || "AI, 개발, 바이브코딩, 생산성"}

### 디자인할 콘텐츠 (idea_index 로 참조)
${params.ideas.map(formatDesignTarget).join("\n\n")}

지시:
1. 목록의 모든 콘텐츠에 가이드를 하나씩 만든다 (idea_index 를 정확히 쓴다).
2. 오늘 콘텐츠들은 같은 브랜드로 보이도록 컬러 · 타이포 규칙을 통일하되, 콘텐츠마다 강조색 하나는 달라도 된다.
3. layout 은 캐러셀이면 슬라이드 순서대로, 릴스면 장면(초 단위) 순서대로, 글(Threads/Blog)이면 대표 이미지와 본문 강조 방식 위주로 쓴다.
4. text 는 기획 원고를 줄여 쓴다. 원고에 없는 사실이나 수치를 넣지 않는다.
5. color_palette 의 hex 는 #RRGGBB 형식. 글자와 배경의 명도 대비가 충분한지 확인한다.
`;
}
