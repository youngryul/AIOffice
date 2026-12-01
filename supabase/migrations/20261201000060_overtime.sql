-- 야근: 퇴근 시간에 남은 업무가 있으면 직원이 스스로 판단해 야근한다.
--  - 업무일 단계에 'overtime' 추가 (CEO 보고 다음, 퇴근 전)
--  - 직원 상태에 'overtime' (야근중) 추가
--  - 야근 결과물은 aio_task_results.stage = 'overtime'

alter table public.aio_workday_runs drop constraint if exists aio_workday_runs_stage_check;
alter table public.aio_workday_runs add constraint aio_workday_runs_stage_check check (stage in (
  'morning_meeting', 'research', 'team_review', 'team_chat', 'analysis', 'content', 'build_design',
  'executive_meeting', 'executive_summary', 'overtime', 'done'));

alter table public.aio_employees drop constraint if exists aio_employees_status_check;
alter table public.aio_employees add constraint aio_employees_status_check check (status in (
  'working', 'researching', 'writing', 'meeting', 'approving', 'break', 'overtime', 'offline'));

alter table public.aio_task_results drop constraint if exists aio_task_results_stage_check;
alter table public.aio_task_results add constraint aio_task_results_stage_check check (stage in (
  'research', 'review', 'analysis', 'content', 'summary', 'engineering', 'design', 'custom', 'overtime'));
