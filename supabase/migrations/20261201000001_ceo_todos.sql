-- ---------------------------------------------------------------------
-- CEO 할 일 + 직원 수신함
--
--  aio_ceo_todos          : CEO 가 직접 해야 하는 일 (권한·예산·결정·자료 제공 등). 주로 성과 면담에서 직원이 요청해 생긴다.
--  aio_ceo_todo_requests  : 그 일을 요청한 직원들. 여러 직원이 같은 일을 요청하면 할 일은 하나, 요청자만 늘어난다.
--  aio_employee_messages  : 직원이 받은 CEO 메시지 (할 일 완료/보류 알림 등). 다음 업무 프롬프트에 들어가고, 처음 읽힌 시각을 read_at 에 남긴다.
-- ---------------------------------------------------------------------
create table if not exists public.aio_ceo_todos (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.aio_companies(id) on delete cascade,
  title            text not null,
  detail           text,
  priority         text not null default 'normal' check (priority in ('high', 'normal', 'low')),
  status           text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  source           text not null default 'review' check (source in ('review', 'manual')),
  resolution_note  text,
  resolved_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists aio_ceo_todos_company_idx on public.aio_ceo_todos(company_id, status, created_at desc);

create table if not exists public.aio_ceo_todo_requests (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.aio_companies(id) on delete cascade,
  todo_id       uuid not null references public.aio_ceo_todos(id) on delete cascade,
  employee_id   uuid not null references public.aio_employees(id) on delete cascade,
  review_id     uuid references public.aio_performance_reviews(id) on delete set null,
  request_note  text,
  created_at    timestamptz not null default now(),
  unique (todo_id, employee_id)
);
create index if not exists aio_ceo_todo_requests_todo_idx on public.aio_ceo_todo_requests(todo_id);
create index if not exists aio_ceo_todo_requests_employee_idx on public.aio_ceo_todo_requests(company_id, employee_id);

create table if not exists public.aio_employee_messages (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  employee_id  uuid not null references public.aio_employees(id) on delete cascade,
  sender       text not null default 'ceo' check (sender in ('ceo')),
  kind         text not null default 'note' check (kind in ('ceo_todo_done', 'ceo_todo_dismissed', 'note')),
  todo_id      uuid references public.aio_ceo_todos(id) on delete set null,
  content      text not null,
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists aio_employee_messages_employee_idx on public.aio_employee_messages(employee_id, created_at desc);

-- RLS: 다른 업무 테이블과 같이 자기 회사 행만 CRUD, anon 은 접근 불가
do $$
declare t text;
begin
  foreach t in array array['aio_ceo_todos', 'aio_ceo_todo_requests', 'aio_employee_messages']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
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

drop trigger if exists aio_ceo_todos_set_updated_at on public.aio_ceo_todos;
create trigger aio_ceo_todos_set_updated_at before update on public.aio_ceo_todos
  for each row execute function public.aio_set_updated_at();
