-- ---------------------------------------------------------------------
-- 주간 성과 면담 (매주 월요일 CEO ↔ 직원 1:1)
--
--  aio_performance_reviews : 직원 1명 × 1주(월요일 기준) = 면담 1건. 시작 시점의 성과 스냅샷과 면담 결과(잘한 점 / 보완점 / 실행 항목)를 저장한다.
--  aio_review_messages     : 면담 대화 (CEO ↔ 직원)
--  aio_employees.growth_focus : 면담에서 합의한 개선 지침. AI 직원의 모든 업무 프롬프트에 들어가 다음 주 행동을 실제로 바꾼다.
-- ---------------------------------------------------------------------
alter table public.aio_employees
  add column if not exists growth_focus text;

create table if not exists public.aio_performance_reviews (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references public.aio_companies(id) on delete cascade,
  employee_id          uuid not null references public.aio_employees(id) on delete cascade,
  week_start           date not null,
  status               text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  snapshot             jsonb not null default '{}'::jsonb,
  summary              text,
  strengths            jsonb not null default '[]'::jsonb,
  improvements         jsonb not null default '[]'::jsonb,
  action_items         jsonb not null default '[]'::jsonb,
  growth_goal          text,
  employee_commitment  text,
  coaching_note        text,
  suggested_rating     int check (suggested_rating between 1 and 5),
  ceo_rating           int check (ceo_rating between 1 and 5),
  completed_at         timestamptz,
  applied_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (employee_id, week_start)
);
create index if not exists aio_performance_reviews_company_idx on public.aio_performance_reviews(company_id, week_start desc);

create table if not exists public.aio_review_messages (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.aio_companies(id) on delete cascade,
  review_id   uuid not null references public.aio_performance_reviews(id) on delete cascade,
  sender      text not null check (sender in ('ceo', 'employee')),
  content     text not null,
  emotion     text,
  created_at  timestamptz not null default now()
);
create index if not exists aio_review_messages_review_idx on public.aio_review_messages(review_id, created_at);

-- RLS: 다른 업무 테이블과 같이 자기 회사 행만 CRUD
do $$
declare t text;
begin
  foreach t in array array['aio_performance_reviews', 'aio_review_messages']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (company_id = public.aio_current_company_id())', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (company_id = public.aio_current_company_id())', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (company_id = public.aio_current_company_id()) with check (company_id = public.aio_current_company_id())', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (company_id = public.aio_current_company_id())', t || '_delete', t);
  end loop;
end $$;

drop trigger if exists aio_performance_reviews_set_updated_at on public.aio_performance_reviews;
create trigger aio_performance_reviews_set_updated_at before update on public.aio_performance_reviews
  for each row execute function public.aio_set_updated_at();
