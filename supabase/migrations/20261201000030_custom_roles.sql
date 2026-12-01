-- ---------------------------------------------------------------------
-- 직무 직접 만들기 (custom role)
--
-- CEO 가 채용 화면에서 직무명 · 하는 일 · 매일 만들 결과물을 적으면 코드/DB 수정 없이 바로 채용된다.
--  - role = 'custom' 하나로 모든 직접 만든 직무를 표현하고, 직무 정의는 직원 행의 custom_role(jsonb)에 둔다.
--    { title, description, duties[], deliverable, web_search }
--  - 부서 'operations'(운영팀) 추가: 마케팅 · 영업 · 재무 · 법무처럼 기존 팀에 맞지 않는 직무의 기본 부서
--  - 업무 결과는 aio_task_results.stage = 'custom' 으로 저장
--
-- 이 마이그레이션 이후로는 새 직무가 생겨도 마이그레이션이 필요 없다.
-- (업무 흐름에 깊이 맞물리는 정식 역할을 만들 때만 20261201000010 처럼 제약을 다시 만든다)
-- ---------------------------------------------------------------------

alter table public.aio_employees add column if not exists custom_role jsonb;

alter table public.aio_employees drop constraint if exists aio_employees_role_check;
alter table public.aio_employees add constraint aio_employees_role_check check (role in (
  'chief_of_staff', 'ai_trend_researcher', 'vibe_coding_researcher', 'market_researcher',
  'business_analyst', 'brand_strategist', 'content_strategist', 'fact_checker',
  'developer', 'designer', 'custom'));

alter table public.aio_employees drop constraint if exists aio_employees_department_check;
alter table public.aio_employees add constraint aio_employees_department_check check (department in (
  'executive', 'research', 'strategy', 'content', 'quality', 'engineering', 'design', 'operations'));

alter table public.aio_task_results drop constraint if exists aio_task_results_stage_check;
alter table public.aio_task_results add constraint aio_task_results_stage_check check (stage in (
  'research', 'review', 'analysis', 'content', 'summary', 'engineering', 'design', 'custom'));
