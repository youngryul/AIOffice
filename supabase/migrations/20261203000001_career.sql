-- ---------------------------------------------------------------------
-- 직급 · 연봉 · 승진 제도
--
-- 1) 연봉: aio_employees.salary (만원/년), position_since (현 직급이 된 날)
--    aio_salary_history : 연봉 변경 기록 (정기 평가 · 승진 · CEO 조정)
-- 2) 정기 평가: 인사팀장이 14일마다 등급(S~D)을 매기고 연봉 조정안을 CEO 결재로 올린다.
--    aio_hr_evaluations : 평가 결과 (results jsonb)
-- 3) 면담: 승진 대상자 면담(→ 승진 결재) · 위험 직원 고충 면담
--    aio_hr_interviews
-- 4) 인사팀 제안에 승진 · 연봉 조정 추가 (aio_hr_proposals.kind, payload)
-- ---------------------------------------------------------------------

alter table public.aio_employees add column if not exists salary integer;
alter table public.aio_employees add column if not exists position_since date;
alter table public.aio_employees drop constraint if exists aio_employees_salary_check;
alter table public.aio_employees add constraint aio_employees_salary_check check (salary is null or salary between 0 and 100000);

-- 기존 직원: 직급 입사 연봉 · 입사일로 채운다
update public.aio_employees set salary = case position
  when 'intern' then 2600 when 'associate' then 3600 when 'senior' then 4600
  when 'manager' then 6000 when 'director' then 7800 when 'executive' then 10500 else 3600 end
where salary is null;
update public.aio_employees set position_since = (hired_at at time zone 'Asia/Seoul')::date where position_since is null;

create table if not exists public.aio_salary_history (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.aio_companies(id) on delete cascade,
  employee_id    uuid not null references public.aio_employees(id) on delete cascade,
  position       text not null,
  salary_before  integer not null,
  salary_after   integer not null,
  kind           text not null check (kind in ('review', 'promotion', 'ceo')),
  grade          text,
  reason         text,
  created_at     timestamptz not null default now()
);
create index if not exists aio_salary_history_employee_idx on public.aio_salary_history(company_id, employee_id, created_at desc);

create table if not exists public.aio_hr_evaluations (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.aio_companies(id) on delete cascade,
  run_id      uuid references public.aio_workday_runs(id) on delete set null,
  author_id   uuid references public.aio_employees(id) on delete set null,
  results     jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists aio_hr_evaluations_company_idx on public.aio_hr_evaluations(company_id, created_at desc);

create table if not exists public.aio_hr_interviews (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.aio_companies(id) on delete cascade,
  employee_id     uuid not null references public.aio_employees(id) on delete cascade,
  interviewer_id  uuid references public.aio_employees(id) on delete set null,
  kind            text not null check (kind in ('promotion', 'care')),
  summary         text not null,
  concern         text,
  hr_opinion      text,
  recommendation  text not null check (recommendation in ('promote', 'hold', 'support')),
  transcript      jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now()
);
create index if not exists aio_hr_interviews_company_idx on public.aio_hr_interviews(company_id, created_at desc);
create index if not exists aio_hr_interviews_employee_idx on public.aio_hr_interviews(company_id, employee_id, created_at desc);

alter table public.aio_hr_proposals add column if not exists payload jsonb not null default '{}'::jsonb;
alter table public.aio_hr_proposals drop constraint if exists aio_hr_proposals_kind_check;
alter table public.aio_hr_proposals add constraint aio_hr_proposals_kind_check check (kind in ('leave', 'event', 'promotion', 'salary'));

-- RLS: 자기 회사 행만 CRUD, anon 은 접근 불가
do $$
declare t text;
begin
  foreach t in array array['aio_salary_history', 'aio_hr_evaluations', 'aio_hr_interviews']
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
