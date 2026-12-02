-- ---------------------------------------------------------------------
-- 직원 경고 · 해고
--
--  aio_employee_warnings      : CEO(또는 시스템)가 직원에게 준 경고. revoked_at 이 비어 있는 경고가 "유효 경고".
--                               유효 경고가 3회가 되면 직원은 자동으로 해고된다.
--  aio_employees.fired_reason : 해고 사유 (경고 누적 / 성과 미달 / CEO 결정). 재고용하면 비운다.
--
-- 성과 미달 해고(종합 성과가 지나치게 낮음)는 성과 재계산 시 코드(FIRING_RULES)에서 판정한다.
-- ---------------------------------------------------------------------
alter table public.aio_employees
  add column if not exists fired_reason text;

create table if not exists public.aio_employee_warnings (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.aio_companies(id) on delete cascade,
  employee_id  uuid not null references public.aio_employees(id) on delete cascade,
  reason       text not null,
  source       text not null default 'ceo' check (source in ('ceo', 'system')),
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists aio_employee_warnings_employee_idx on public.aio_employee_warnings(company_id, employee_id, created_at desc);

-- RLS: 다른 업무 테이블과 같이 자기 회사 행만 CRUD, anon 은 접근 불가
do $$
declare t text;
begin
  foreach t in array array['aio_employee_warnings']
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
