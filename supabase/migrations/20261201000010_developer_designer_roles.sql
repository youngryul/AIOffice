-- ---------------------------------------------------------------------
-- 개발자 · 디자이너 직원 추가
--
--  - 역할: developer(개발팀), designer(디자인팀)
--  - 업무 단계: build_design (콘텐츠 기획 다음, 임원 회의 전)
--      · 개발자 → 사업 기회 기술 검토 (aio_opportunities.tech_review)
--      · 디자이너 → 콘텐츠 디자인 가이드 (aio_content_ideas.design_guide)
--
-- 역할/부서/업무 종류는 check constraint 로 관리한다 (src/lib/types/domain.ts 와 1:1).
-- 새 역할을 추가할 때는 이 파일처럼 제약을 다시 만든다.
-- ---------------------------------------------------------------------

alter table public.aio_employees drop constraint if exists aio_employees_role_check;
alter table public.aio_employees add constraint aio_employees_role_check check (role in (
  'chief_of_staff', 'ai_trend_researcher', 'vibe_coding_researcher', 'market_researcher',
  'business_analyst', 'brand_strategist', 'content_strategist', 'fact_checker',
  'developer', 'designer'));

alter table public.aio_employees drop constraint if exists aio_employees_department_check;
alter table public.aio_employees add constraint aio_employees_department_check check (department in (
  'executive', 'research', 'strategy', 'content', 'quality', 'engineering', 'design'));

alter table public.aio_tasks drop constraint if exists aio_tasks_task_type_check;
alter table public.aio_tasks add constraint aio_tasks_task_type_check check (task_type in (
  'research', 'review', 'analysis', 'content', 'meeting', 'summary', 'custom', 'engineering', 'design'));

alter table public.aio_task_results drop constraint if exists aio_task_results_stage_check;
alter table public.aio_task_results add constraint aio_task_results_stage_check check (stage in (
  'research', 'review', 'analysis', 'content', 'summary', 'engineering', 'design'));

alter table public.aio_workday_runs drop constraint if exists aio_workday_runs_stage_check;
alter table public.aio_workday_runs add constraint aio_workday_runs_stage_check check (stage in (
  'morning_meeting', 'research', 'team_review', 'analysis', 'content', 'build_design',
  'executive_meeting', 'executive_summary', 'done'));

-- 개발자의 기술 검토 (verdict, 추천 스택, MVP 기능, 개발 단계, 예상 기간, 기술 위험 …)
alter table public.aio_opportunities add column if not exists tech_review jsonb;
-- 디자이너의 디자인 가이드 (컨셉, 컬러, 타이포, 장면별 레이아웃, 썸네일, 이미지 프롬프트 …)
alter table public.aio_content_ideas add column if not exists design_guide jsonb;
