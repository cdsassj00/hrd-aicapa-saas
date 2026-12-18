-- 0051_report_insights.sql
--
-- 응시자 리포트 심화 분석(사고 과정 프로필 + 면접 질문 가이드)을 세션마다 한 건 저장한다.
-- 분석은 AI 호출이라 비싸고 느리다 — 한 번 만들면 다시 열 때는 저장본을 읽는다(다시 만들기는 명시적으로).
--
--   만드는 쪽: report-insights 엣지 함수(service_role)만. 화면·사용자는 직접 쓰지 못한다.
--   읽는 쪽  : 그 조직의 채점 권한자(소유자·관리자·감독관)와 플랫폼 운영자. 응시자 본인은 읽지 못한다
--              — 면접 질문이 담겨 있어 응시자에게 보이면 면접이 무의미해진다.
--   세션이 지워지면 함께 지운다(보존 기간 만료 파기와 같이 움직인다).

create table if not exists public.report_insights (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  session_id  uuid not null unique references public.exam_sessions(id) on delete cascade,
  payload     jsonb not null,
  model       text,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table public.report_insights is
  '응시자 리포트 심화 분석(행동 태그·결정적 장면·강점/확인점·면접 질문). report-insights 함수만 쓴다';

create index if not exists report_insights_org_idx on public.report_insights (org_id, created_at desc);

-- 세션과 조직이 어긋난 행을 막는다(service_role 이 잘못 넣어도 테넌트 경계가 깨지지 않게)
create or replace function public._report_insights_org_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.exam_sessions s where s.id = new.session_id and s.org_id = new.org_id) then
    raise exception '세션과 조직이 일치하지 않습니다' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public._report_insights_org_guard() from public, anon, authenticated;

drop trigger if exists report_insights_org_guard on public.report_insights;
create trigger report_insights_org_guard
  before insert or update on public.report_insights
  for each row execute function public._report_insights_org_guard();

alter table public.report_insights enable row level security;

drop policy if exists "report insights read" on public.report_insights;
create policy "report insights read" on public.report_insights
  for select to authenticated
  using (public.is_platform_admin() or public.is_org_examiner(org_id));

revoke insert, update, delete, truncate on public.report_insights from anon, authenticated;
revoke select on public.report_insights from anon;
grant select on public.report_insights to authenticated;
grant all on public.report_insights to service_role;
