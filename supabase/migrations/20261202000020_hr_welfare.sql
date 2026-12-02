-- ---------------------------------------------------------------------
-- 인사팀 · 복지 · 회사 행사
--
-- 1) 컨디션: 직원마다 체력(stamina) · 사기(morale) 0~100
--    야근 · 경고 · 반려 · 동료 해고 → 내려가고, 정시 퇴근 · 연차 · 승인 · 승진 · 사담 · 행사 → 올라간다.
--    체력이 바닥나면 다음 날 번아웃 연차(leave_until), 사기가 바닥나면 스스로 퇴사한다.
--  aio_employees.stamina / morale / leave_until / leave_reason
--  aio_employee_condition_log : 컨디션이 바뀐 이유 기록
--
-- 2) 인사팀장(hr_manager) 직무: 주 1회 인사 보고서를 쓰고 연차 · 행사를 CEO 결재로 제안한다.
--  aio_hr_reports    : 주간 인사 보고서
--  aio_hr_proposals  : 보고서의 제안 (결재 안건 related_entity_type = 'hr_proposal')
--
-- 3) 회사 행사: 복지 포인트로 회식 · 퀴즈 대회 · 워크숍 · MVP 시상 · 근속 파티를 연다.
--  aio_company_settings.welfare_points
--  aio_company_events : 행사 (행사 날 업무일의 '회사 행사' 단계에서 열린다)
-- ---------------------------------------------------------------------

-- 1) 컨디션
alter table public.aio_employees add column if not exists stamina integer not null default 80;
alter table public.aio_employees add column if not exists morale integer not null default 70;
alter table public.aio_employees add column if not exists leave_until date;
alter table public.aio_employees add column if not exists leave_reason text;
alter table public.aio_employees drop constraint if exists aio_employees_stamina_check;
alter table public.aio_employees add constraint aio_employees_stamina_check check (stamina between 0 and 100);
alter table public.aio_employees drop constraint if exists aio_employees_morale_check;
alter table public.aio_employees add constraint aio_employees_morale_check check (morale between 0 and 100);

alter table public.aio_employees drop constraint if exists aio_employees_status_check;
alter table public.aio_employees add constraint aio_employees_status_check check (status in (
  'working', 'researching', 'writing', 'meeting', 'approving', 'break', 'overtime', 'leave', 'offline'));

create table if not exists public.aio_employee_condition_log (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.aio_companies(id) on delete cascade,
  employee_id    uuid not null references public.aio_employees(id) on delete cascade,
  stamina_delta  integer not null default 0,
  morale_delta   integer not null default 0,
  stamina        integer not null,
  morale         integer not null,
  reason         text not null,
  created_at     timestamptz not null default now()
);
create index if not exists aio_employee_condition_log_employee_idx on public.aio_employee_condition_log(company_id, employee_id, created_at desc);

-- 2) 인사팀장
alter table public.aio_employees drop constraint if exists aio_employees_role_check;
alter table public.aio_employees add constraint aio_employees_role_check check (role in (
  'chief_of_staff', 'ai_trend_researcher', 'vibe_coding_researcher', 'market_researcher',
  'business_analyst', 'brand_strategist', 'content_strategist', 'fact_checker',
  'developer', 'designer', 'hr_manager', 'custom'));

create table if not exists public.aio_hr_reports (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.aio_companies(id) on delete cascade,
  run_id      uuid references public.aio_workday_runs(id) on delete set null,
  author_id   uuid references public.aio_employees(id) on delete set null,
  summary     text not null,
  risks       jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists aio_hr_reports_company_idx on public.aio_hr_reports(company_id, created_at desc);

create table if not exists public.aio_hr_proposals (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  report_id    uuid references public.aio_hr_reports(id) on delete cascade,
  kind         text not null check (kind in ('leave', 'event')),
  employee_id  uuid references public.aio_employees(id) on delete set null,
  event_kind   text,
  title        text not null,
  reason       text,
  status       text not null default 'pending' check (status in ('pending', 'done', 'declined')),
  created_at   timestamptz not null default now()
);
create index if not exists aio_hr_proposals_company_idx on public.aio_hr_proposals(company_id, created_at desc);

alter table public.aio_approvals drop constraint if exists aio_approvals_type_check;
alter table public.aio_approvals add constraint aio_approvals_type_check check (type in (
  'research', 'opportunity', 'content', 'strategy', 'project', 'promotion', 'budget', 'welfare', 'other'));

-- 3) 복지 포인트 · 회사 행사
alter table public.aio_company_settings add column if not exists welfare_points integer not null default 100;

create table if not exists public.aio_company_events (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  kind         text not null check (kind in ('dinner', 'quiz', 'workshop', 'mvp', 'anniversary')),
  title        text not null,
  event_date   date not null,
  honoree_id   uuid references public.aio_employees(id) on delete set null,
  cost         integer not null default 0,
  created_by   text not null default 'ceo' check (created_by in ('ceo', 'hr', 'system')),
  status       text not null default 'planned' check (status in ('planned', 'done', 'cancelled')),
  room_id      uuid references public.aio_chat_rooms(id) on delete set null,
  summary      text,
  created_at   timestamptz not null default now(),
  held_at      timestamptz
);
create index if not exists aio_company_events_company_idx on public.aio_company_events(company_id, event_date desc);

alter table public.aio_chat_rooms drop constraint if exists aio_chat_rooms_kind_check;
alter table public.aio_chat_rooms add constraint aio_chat_rooms_kind_check check (kind in ('work', 'casual', 'event'));

-- RLS: 다른 업무 테이블과 같이 자기 회사 행만 CRUD, anon 은 접근 불가
do $$
declare t text;
begin
  foreach t in array array['aio_employee_condition_log', 'aio_hr_reports', 'aio_hr_proposals', 'aio_company_events']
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

-- 업무 단계: 야근 다음에 '회사 행사' · '인사 정리'
alter table public.aio_workday_runs drop constraint if exists aio_workday_runs_stage_check;
alter table public.aio_workday_runs add constraint aio_workday_runs_stage_check check (stage in (
  'morning_meeting', 'research', 'team_review', 'team_chat', 'small_talk', 'analysis', 'content', 'build_design',
  'executive_meeting', 'executive_summary', 'overtime', 'company_event', 'hr_review', 'done'));
