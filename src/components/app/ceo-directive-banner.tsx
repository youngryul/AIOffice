import Link from "next/link";
import { MegaphoneIcon } from "lucide-react";

/** 오늘의 CEO 지시 — 오피스 화면 상단. 지시가 없으면 아무것도 그리지 않는다. */
export function CeoDirectiveBanner({ directives }: { directives: { id: string; content: string }[] }) {
  if (!directives.length) return null;
  return (
    <section aria-label="오늘의 CEO 지시" className="flex items-start gap-3 rounded-2xl border-2 border-primary/40 bg-accent/60 px-4 py-3">
      <MegaphoneIcon className="mt-0.5 size-5 shrink-0 text-primary" />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="text-xs font-semibold text-muted-foreground">오늘의 CEO 지시 · 전 직원 공유 중</p>
        <ul className="grid gap-0.5 text-sm font-medium">
          {directives.map((d) => (
            <li key={d.id}>“{d.content}”</li>
          ))}
        </ul>
      </div>
      <Link href="/dashboard" className="shrink-0 text-xs text-muted-foreground hover:text-foreground">
        지시 추가 →
      </Link>
    </section>
  );
}
