import { CritterAvatar } from "@/components/app/critter";
import { Badge } from "@/components/ui/badge";
import { TECH_VERDICT_META, type StoredDesignGuide, type StoredTechReview } from "@/lib/agents/build-design";
import { formatDate } from "@/lib/utils";

function ItemList({ title, items, ordered = false }: { title: string; items: string[]; ordered?: boolean }) {
  if (!items.length) return null;
  const List = ordered ? "ol" : "ul";
  return (
    <div className="grid content-start gap-1.5">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      <List className={ordered ? "list-decimal space-y-1 pl-5 text-sm" : "space-y-1 text-sm"}>
        {items.map((x, i) => (
          <li key={i} className={ordered ? undefined : "flex gap-1.5"}>
            {ordered ? null : (
              <span className="text-muted-foreground" aria-hidden>
                ·
              </span>
            )}
            {x}
          </li>
        ))}
      </List>
    </div>
  );
}

function Byline({ role, name, at }: { role: "developer" | "designer"; name: string | undefined; at: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <CritterAvatar role={role} avatar={role === "developer" ? "🛠️" : "🎨"} status="working" size="sm" />
      {name ?? (role === "developer" ? "개발자" : "디자이너")} · {formatDate(at, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
    </span>
  );
}

/** 사업 기회 상세 — 개발자 기술 검토 */
export function TechReviewPanel({ review }: { review: StoredTechReview }) {
  const meta = TECH_VERDICT_META[review.verdict];
  return (
    <section className="grid gap-4 rounded-2xl border-2 bg-card p-5" aria-labelledby="tech-review-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tech-review-heading" className="font-[family-name:var(--font-cute)] text-xl">
          🛠️ 개발자 기술 검토
        </h2>
        <Byline role="developer" name={review.reviewer?.name} at={review.reviewed_at} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Badge variant={meta.variant} className="text-sm">
          {meta.emoji} {meta.label}
        </Badge>
        <span className="text-sm text-muted-foreground">
          실현 가능성 <b className="text-foreground tabular-nums">{review.feasibility_score}</b>/100
        </span>
        <span className="text-sm text-muted-foreground">
          MVP 예상 <b className="text-foreground tabular-nums">{review.estimated_days}일</b>
        </span>
      </div>
      {review.verdict_reason ? <p className="text-sm leading-relaxed">{review.verdict_reason}</p> : null}
      {review.first_prototype ? (
        <p className="rounded-xl bg-sky-50 p-3 text-sm dark:bg-sky-950/40">
          <b className="text-sky-800 dark:text-sky-300">이번 주 첫 프로토타입</b> — {review.first_prototype}
        </p>
      ) : null}
      <div className="grid gap-5 md:grid-cols-2">
        <ItemList title="MVP 핵심 기능" items={review.mvp_features} />
        <ItemList title="개발 순서" items={review.build_steps} ordered />
        <ItemList title="추천 기술 스택" items={review.recommended_stack} />
        <ItemList title="기술 위험 · 막히는 지점" items={review.technical_risks} />
        <ItemList title="활용할 API · 오픈소스" items={review.reusable_tools} />
      </div>
    </section>
  );
}

/** 콘텐츠 상세 — 디자이너 디자인 가이드 */
export function DesignGuidePanel({ guide }: { guide: StoredDesignGuide }) {
  return (
    <section className="grid gap-4 rounded-2xl border-2 bg-card p-5" aria-labelledby="design-guide-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="design-guide-heading" className="font-[family-name:var(--font-cute)] text-xl">
          🎨 디자인 가이드
        </h2>
        <Byline role="designer" name={guide.designer?.name} at={guide.designed_at} />
      </div>
      <div className="grid gap-1">
        <p className="text-base font-medium">{guide.concept}</p>
        {guide.mood_keywords.length ? (
          <div className="flex flex-wrap gap-1.5">
            {guide.mood_keywords.map((k) => (
              <Badge key={k} variant="outline">
                #{k}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
        {guide.color_palette.length ? (
          <div className="grid content-start gap-1.5">
            <h3 className="text-xs font-semibold text-muted-foreground">컬러</h3>
            <ul className="flex flex-wrap gap-2">
              {guide.color_palette.map((c) => (
                <li key={`${c.hex}-${c.usage}`} className="flex items-center gap-2 rounded-xl border bg-muted/40 py-1 pr-2.5 pl-1">
                  <span className="size-7 rounded-lg border border-black/10" style={{ backgroundColor: c.hex }} aria-hidden />
                  <span className="grid leading-tight">
                    <span className="font-mono text-[11px] uppercase">{c.hex}</span>
                    <span className="text-[11px] text-muted-foreground">{c.usage}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="grid content-start gap-3">
          {guide.typography ? (
            <div>
              <h3 className="text-xs font-semibold text-muted-foreground">타이포그래피</h3>
              <p className="mt-1 text-sm">{guide.typography}</p>
            </div>
          ) : null}
          {guide.thumbnail_text ? (
            <div>
              <h3 className="text-xs font-semibold text-muted-foreground">썸네일 · 첫 장 문구</h3>
              <p className="mt-1 text-lg font-bold">“{guide.thumbnail_text}”</p>
            </div>
          ) : null}
        </div>
      </div>

      {guide.layout.length ? (
        <div className="grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">장면별 구성</h3>
          <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {guide.layout.map((l, i) => (
              <li key={i} className="grid content-start gap-1 rounded-xl border bg-muted/30 p-3 text-sm">
                <span className="text-xs font-semibold text-primary">{l.section || `장면 ${i + 1}`}</span>
                <span>{l.visual}</span>
                {l.text ? <span className="rounded-md bg-card px-2 py-1 text-xs font-medium">“{l.text}”</span> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {guide.image_prompts.length ? (
          <div className="grid content-start gap-1.5">
            <h3 className="text-xs font-semibold text-muted-foreground">이미지 생성 프롬프트</h3>
            {guide.image_prompts.map((p, i) => (
              <p key={i} className="rounded-md bg-muted/50 p-2 font-mono text-xs">
                {p}
              </p>
            ))}
          </div>
        ) : null}
        <ItemList title="피해야 할 것" items={guide.avoid} />
      </div>
    </section>
  );
}
