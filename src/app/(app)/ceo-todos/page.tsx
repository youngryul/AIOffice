import type { Metadata } from "next";
import Link from "next/link";
import { CritterAvatar } from "@/components/app/critter";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { compareOpenTodos, type CeoTodoPriority, type CeoTodoStatus } from "@/lib/agents/prompts/ceo-todos";
import { CEO_TODO_PRIORITY_META, CEO_TODO_STATUS_META } from "@/lib/labels";
import { isMissingTableError } from "@/lib/services/reviews";
import { requireCompany } from "@/lib/services/session";
import { formatDate, formatDateTime } from "@/lib/utils";
import { AddTodoForm, TodoResolvePanel } from "./todo-forms";

export const metadata: Metadata = { title: "CEO 할 일" };

const SELECT =
  "id, title, detail, priority, status, source, resolution_note, resolved_at, created_at, requests:aio_ceo_todo_requests(id, review_id, request_note, created_at, employees:aio_employees(id, name, role, avatar, is_active))";

export default async function CeoTodosPage() {
  const { supabase, companyId } = await requireCompany();
  const [openRes, resolvedRes] = await Promise.all([
    supabase.from("aio_ceo_todos").select(SELECT).eq("company_id", companyId).eq("status", "open").order("created_at", { ascending: false }).limit(100),
    supabase.from("aio_ceo_todos").select(SELECT).eq("company_id", companyId).neq("status", "open").order("resolved_at", { ascending: false }).limit(30),
  ]);

  if (isMissingTableError(openRes.error)) {
    return (
      <div className="grid gap-6">
        <PageHeader title="CEO 할 일" />
        <EmptyState icon="🛠️" title="CEO 할 일 기능용 DB 테이블이 아직 없습니다">
          Supabase Dashboard → SQL Editor 에서 <code>supabase/migrations/20261201000001_ceo_todos.sql</code> 을 실행한 뒤 새로고침하세요.
        </EmptyState>
      </div>
    );
  }

  const open = (openRes.data ?? [])
    .map((t) => ({ ...t, requestCount: t.requests.length }))
    .sort(compareOpenTodos);
  const resolved = resolvedRes.data ?? [];
  const urgent = open.filter((t) => t.priority === "high").length;

  return (
    <div className="grid gap-8">
      <PageHeader
        title="CEO 할 일"
        description="직원들이 성과 면담에서 요청한, CEO 가 직접 해야 하는 일입니다. 처리하면 요청한 직원에게 메시지가 가고 다음 업무부터 반영됩니다."
        actions={<AddTodoForm />}
      />

      <section className="grid gap-4" aria-labelledby="open-todos">
        <h2 id="open-todos" className="flex items-center gap-2 text-lg font-semibold">
          남은 일 <span className="text-sm font-normal text-muted-foreground">{open.length}건{urgent ? ` · 급함 ${urgent}건` : ""}</span>
        </h2>
        {open.length ? (
          <ul className="grid gap-4 xl:grid-cols-2">
            {open.map((t) => {
              const priority = CEO_TODO_PRIORITY_META[t.priority as CeoTodoPriority] ?? CEO_TODO_PRIORITY_META.normal;
              const requesters = t.requests.filter((r) => r.employees);
              return (
                <li key={t.id} id={t.id} className="grid scroll-mt-20 content-start gap-3 rounded-2xl border-2 bg-card p-4 sm:p-5">
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant={priority.variant}>{priority.label}</Badge>
                      <span>{t.source === "review" ? "면담 요청" : "직접 추가"}</span>
                      <span>· {formatDate(t.created_at)}</span>
                    </div>
                    <h3 className="text-base font-semibold">{t.title}</h3>
                    {t.detail ? <p className="text-sm whitespace-pre-line text-muted-foreground">{t.detail}</p> : null}
                  </div>

                  {requesters.length ? (
                    <div className="grid gap-2">
                      <p className="text-xs font-semibold text-muted-foreground">요청한 직원 {requesters.length}명</p>
                      <ul className="grid gap-2">
                        {requesters.map((r) => (
                          <li key={r.id} className="flex items-start gap-2.5 rounded-xl bg-muted/50 p-2.5">
                            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-card">
                              <CritterAvatar role={r.employees!.role} avatar={r.employees!.avatar} status="working" size="sm" />
                            </span>
                            <div className="grid min-w-0 gap-0.5 text-sm">
                              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <Link href={`/employees/${r.employees!.id}`} className="font-medium hover:underline">
                                  {r.employees!.name}
                                </Link>
                                {!r.employees!.is_active ? <Badge variant="danger">퇴사</Badge> : null}
                                {r.review_id ? (
                                  <Link href={`/reviews/${r.review_id}`} className="text-xs text-muted-foreground underline-offset-4 hover:underline">
                                    면담 기록 →
                                  </Link>
                                ) : null}
                              </span>
                              {r.request_note && r.request_note !== t.detail ? <span className="text-xs text-muted-foreground">“{r.request_note}”</span> : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <TodoResolvePanel todoId={t.id} requesterNames={requesters.filter((r) => r.employees!.is_active).map((r) => r.employees!.name)} />
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon="🧹" title="남은 할 일이 없어요">
            성과 면담에서 직원이 CEO 의 도움(권한 · 예산 · 결정 · 자료 등)을 요청하면, 면담을 마무리할 때 이곳에 자동으로 추가됩니다.
          </EmptyState>
        )}
      </section>

      <section className="grid gap-3" aria-labelledby="resolved-todos">
        <h2 id="resolved-todos" className="text-lg font-semibold">
          처리한 일
        </h2>
        {resolved.length ? (
          <ul className="divide-y rounded-2xl border bg-card">
            {resolved.map((t) => {
              const status = CEO_TODO_STATUS_META[t.status as CeoTodoStatus] ?? CEO_TODO_STATUS_META.done;
              const names = t.requests.map((r) => r.employees?.name).filter(Boolean);
              return (
                <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm">
                  <div className="grid min-w-0 gap-0.5">
                    <p className="font-medium">{t.title}</p>
                    {t.resolution_note ? <p className="text-xs whitespace-pre-line text-muted-foreground">{t.resolution_note}</p> : null}
                    <p className="text-xs text-muted-foreground">{names.length ? `📨 ${names.join(", ")} 님에게 전달` : "요청한 직원 없음"}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={status.variant}>{status.label}</Badge>
                    <span className="text-xs text-muted-foreground">{formatDateTime(t.resolved_at)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">아직 처리한 일이 없습니다.</p>
        )}
      </section>
    </div>
  );
}
