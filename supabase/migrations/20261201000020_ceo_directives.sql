-- ---------------------------------------------------------------------
-- CEO 오늘의 업무 지시 (아침 브리핑에서 비서실장에게 말하면 전사 공유)
--
--  aio_ceo_directives : 회사 × 날짜(회사 타임존) 단위의 CEO 지시. 하루에 여러 번 추가할 수 있다.
--    content     null  = "특별한 지시 없음" (브리핑을 마쳤다는 기록만 남긴다)
--    cos_reply         = 비서실장의 접수 답변
--    team_notes        = 직원별 적용 포인트 [{ employee_id, note }] — 해당 직원의 업무 프롬프트에 함께 들어간다
--  그날의 지시는 모든 AI 직원의 업무 지시(instructions)와 아침 회의 업무 배정 프롬프트에 포함된다.
-- ---------------------------------------------------------------------
create table if not exists public.aio_ceo_directives (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.aio_companies(id) on delete cascade,
  directive_date   date not null,
  content          text check (content is null or char_length(content) between 1 and 500),
  cos_employee_id  uuid references public.aio_employees(id) on delete set null,
  cos_reply        text,
  team_notes       jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now()
);
create index if not exists aio_ceo_directives_company_date_idx on public.aio_ceo_directives(company_id, directive_date desc, created_at);

-- RLS: 다른 업무 테이블과 같이 자기 회사 행만 CRUD, anon 은 접근 불가
alter table public.aio_ceo_directives enable row level security;
revoke all on public.aio_ceo_directives from anon;
drop policy if exists aio_ceo_directives_select on public.aio_ceo_directives;
drop policy if exists aio_ceo_directives_insert on public.aio_ceo_directives;
drop policy if exists aio_ceo_directives_update on public.aio_ceo_directives;
drop policy if exists aio_ceo_directives_delete on public.aio_ceo_directives;
create policy aio_ceo_directives_select on public.aio_ceo_directives for select to authenticated using (company_id = public.aio_current_company_id());
create policy aio_ceo_directives_insert on public.aio_ceo_directives for insert to authenticated with check (company_id = public.aio_current_company_id());
create policy aio_ceo_directives_update on public.aio_ceo_directives for update to authenticated using (company_id = public.aio_current_company_id()) with check (company_id = public.aio_current_company_id());
create policy aio_ceo_directives_delete on public.aio_ceo_directives for delete to authenticated using (company_id = public.aio_current_company_id());
