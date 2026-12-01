-- ---------------------------------------------------------------------
-- 직원 단톡방 (직원끼리 업무 채팅)
--
-- 업무일의 "팀 채팅" 단계(팀 검토 다음)에서 직원이 스스로 필요한 동료를 골라 단톡방을 만들고,
-- 업무 이야기를 나눈 뒤 방을 만든 직원이 결론을 정리한다. 결론은 이후 단계(분석 · 콘텐츠 · 개발/디자인)의
-- 업무 지시에 들어간다. CEO 는 "직원 톡방" 화면에서 모든 방을 볼 수 있다.
--
--  aio_chat_rooms         : 단톡방 (만든 직원, 목적, 결론, 할 일)
--  aio_chat_room_members  : 참여 직원
--  aio_chat_messages      : 메시지 (employee_id 가 null 이면 시스템 안내)
-- ---------------------------------------------------------------------
create table if not exists public.aio_chat_rooms (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.aio_companies(id) on delete cascade,
  run_id           uuid references public.aio_workday_runs(id) on delete set null,
  title            text not null,
  purpose          text,
  created_by       uuid references public.aio_employees(id) on delete set null,
  status           text not null default 'open' check (status in ('open', 'concluded')),
  summary          text,
  action_items     jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now(),
  last_message_at  timestamptz not null default now(),
  concluded_at     timestamptz
);
create index if not exists aio_chat_rooms_company_idx on public.aio_chat_rooms(company_id, last_message_at desc);
create index if not exists aio_chat_rooms_run_idx on public.aio_chat_rooms(run_id);

create table if not exists public.aio_chat_room_members (
  room_id      uuid not null references public.aio_chat_rooms(id) on delete cascade,
  employee_id  uuid not null references public.aio_employees(id) on delete cascade,
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  joined_at    timestamptz not null default now(),
  primary key (room_id, employee_id)
);
create index if not exists aio_chat_room_members_employee_idx on public.aio_chat_room_members(company_id, employee_id);

create table if not exists public.aio_chat_messages (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  room_id      uuid not null references public.aio_chat_rooms(id) on delete cascade,
  employee_id  uuid references public.aio_employees(id) on delete set null,
  kind         text not null default 'message' check (kind in ('message', 'system')),
  content      text not null,
  created_at   timestamptz not null default now()
);
create index if not exists aio_chat_messages_room_idx on public.aio_chat_messages(room_id, created_at);

-- RLS: 다른 업무 테이블과 같이 자기 회사 행만 CRUD, anon 은 접근 불가
do $$
declare t text;
begin
  foreach t in array array['aio_chat_rooms', 'aio_chat_room_members', 'aio_chat_messages']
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

-- 업무 단계에 "팀 채팅" 추가 (팀 검토 다음)
alter table public.aio_workday_runs drop constraint if exists aio_workday_runs_stage_check;
alter table public.aio_workday_runs add constraint aio_workday_runs_stage_check check (stage in (
  'morning_meeting', 'research', 'team_review', 'team_chat', 'analysis', 'content', 'build_design',
  'executive_meeting', 'executive_summary', 'done'));
