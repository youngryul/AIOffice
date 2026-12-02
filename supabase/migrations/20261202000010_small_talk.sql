-- ---------------------------------------------------------------------
-- 점심 사담 + 직원 친밀도
--
-- 업무일의 "점심 사담" 단계(직원 톡방 다음, 점심시간)에서 직원 2~3명이 업무와 상관없는 수다를 떤다.
-- 사담은 기존 단톡방 테이블을 그대로 쓰고 kind = 'casual' 로 구분한다 (결론 · 할 일은 남기지 않아
-- 이후 업무 지시에는 들어가지 않는다).
-- 사담 분위기에 따라 두 직원 사이의 친밀도(-10 ~ 10)가 오르내리고, 친밀도는 업무 톡방에서
-- 함께할 동료를 고를 때 참고된다.
--
--  aio_chat_rooms.kind          : 'work' (업무 톡방) | 'casual' (사담)
--  aio_employee_relationships   : 두 직원 사이 친밀도 (employee_a < employee_b 로 한 쌍에 한 행)
-- ---------------------------------------------------------------------
alter table public.aio_chat_rooms add column if not exists kind text not null default 'work';
alter table public.aio_chat_rooms drop constraint if exists aio_chat_rooms_kind_check;
alter table public.aio_chat_rooms add constraint aio_chat_rooms_kind_check check (kind in ('work', 'casual'));

create table if not exists public.aio_employee_relationships (
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  employee_a   uuid not null references public.aio_employees(id) on delete cascade,
  employee_b   uuid not null references public.aio_employees(id) on delete cascade,
  affinity     integer not null default 0 check (affinity between -10 and 10),
  talks        integer not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (employee_a, employee_b),
  check (employee_a < employee_b)
);
create index if not exists aio_employee_relationships_company_idx on public.aio_employee_relationships(company_id);

alter table public.aio_employee_relationships enable row level security;
revoke all on public.aio_employee_relationships from anon;
drop policy if exists aio_employee_relationships_select on public.aio_employee_relationships;
drop policy if exists aio_employee_relationships_insert on public.aio_employee_relationships;
drop policy if exists aio_employee_relationships_update on public.aio_employee_relationships;
drop policy if exists aio_employee_relationships_delete on public.aio_employee_relationships;
create policy aio_employee_relationships_select on public.aio_employee_relationships for select to authenticated using (company_id = public.aio_current_company_id());
create policy aio_employee_relationships_insert on public.aio_employee_relationships for insert to authenticated with check (company_id = public.aio_current_company_id());
create policy aio_employee_relationships_update on public.aio_employee_relationships for update to authenticated using (company_id = public.aio_current_company_id()) with check (company_id = public.aio_current_company_id());
create policy aio_employee_relationships_delete on public.aio_employee_relationships for delete to authenticated using (company_id = public.aio_current_company_id());

-- 업무 단계에 "점심 사담" 추가 (직원 톡방 다음)
alter table public.aio_workday_runs drop constraint if exists aio_workday_runs_stage_check;
alter table public.aio_workday_runs add constraint aio_workday_runs_stage_check check (stage in (
  'morning_meeting', 'research', 'team_review', 'team_chat', 'small_talk', 'analysis', 'content', 'build_design',
  'executive_meeting', 'executive_summary', 'overtime', 'done'));
