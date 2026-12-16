-- 0049_managed_operation.sql
--
-- 대행 운영: 고객사가 관리자 계정을 받지 않고, 플랫폼 운영자(CDSA)가 대신 시험을 운영한다.
--
-- 지금까지 운영자는 모든 조직을 "볼" 수는 있었지만, 시험 만들기·초대 같은 운영 작업은 그 조직의
-- 구성원일 때만 됐다(테넌트 경계 — 의도된 설계). 그래서 운영자가 들어가려면 도입 문의를 자기 이메일로
-- 넣고 승인하는 우회만 있었다. 이 마이그레이션은 그 경계를 허물지 않고 "운영자가 명시적으로 구성원이
-- 되는" 정식 경로를 만든다. RLS 는 그대로 멤버십 테이블 기준이다.
--
--   platform_create_managed_org   회사명만으로 대행 운영 조직을 만들고 호출한 운영자를 운영 관리자로 넣는다
--   approve_inquiry_managed       도입 문의를 대행 운영으로 승인(요청자 회원가입 불필요)
--   platform_set_operator         기존 조직에 운영자로 참여/해제 — 본인 행만, 이력 남김
--
-- 고객사는 운영 기록(platform_operator_log)을 자기 조직 관리자로 볼 수 있다(누가 언제 들어왔는지 투명하게).

alter table public.organizations
  add column if not exists operation_mode text not null default 'self'
    check (operation_mode in ('self', 'managed'));
comment on column public.organizations.operation_mode is
  'self = 고객사 관리자가 직접 운영, managed = 플랫폼 운영자가 대행 운영';

-- ── platform_operator_log : 운영자 참여·해제 이력(추가 전용) ──
create table if not exists public.platform_operator_log (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  actor      uuid references auth.users(id) on delete set null,
  action     text not null check (action in ('created_managed', 'approved_managed', 'joined', 'left')),
  note       text,
  created_at timestamptz not null default now()
);
alter table public.platform_operator_log enable row level security;
create index if not exists platform_operator_log_org_idx on public.platform_operator_log (org_id, created_at desc);
drop policy if exists "operator log read" on public.platform_operator_log;
create policy "operator log read" on public.platform_operator_log
  for select to authenticated
  using (public.is_platform_admin() or public.is_org_admin(org_id));
revoke insert, update, delete, truncate on public.platform_operator_log from anon, authenticated;
revoke select on public.platform_operator_log from anon;

-- 내부 공용: 대행 운영 조직 생성. 호출자 권한 확인은 바깥 함수가 한다.
create or replace function public._create_managed_org(_name text, _uid uuid)
returns public.organizations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _org public.organizations;
begin
  insert into public.organizations (slug, name, operation_mode)
  values ('org-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10), _name, 'managed')
  returning * into _org;

  insert into public.org_branding (org_id) values (_org.id) on conflict do nothing;

  -- 운영자를 운영 관리자로. invited_by = 본인 → "운영자 참여로 생긴 행"의 표식(해제할 때 이것만 지운다).
  insert into public.org_members (org_id, user_id, role, status, invited_by)
  values (_org.id, _uid, 'org_admin', 'active', _uid);

  -- 응시권 과금 대상. 대행 운영은 계약·계좌이체로 받으므로 무료 체험분은 주지 않는다 —
  -- 계약 수량은 플랫폼 화면의 "응시권 지급"으로 넣는다. 테스트 모드 회차는 응시권 없이 돈다.
  update public.organizations set seat_enforced = true where id = _org.id returning * into _org;
  return _org;
end $$;
revoke all on function public._create_managed_org(text, uuid) from public, anon, authenticated;

create or replace function public.platform_create_managed_org(_name text, _note text default null)
returns public.organizations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid  uuid := auth.uid();
  _org  public.organizations;
  _n    text := nullif(btrim(coalesce(_name, '')), '');
begin
  if _uid is null or not public.is_platform_admin() then
    raise exception '플랫폼 운영자만 대행 운영 조직을 만들 수 있습니다' using errcode = 'insufficient_privilege';
  end if;
  if _n is null then
    raise exception '조직명(회사·기관명)이 필요합니다' using errcode = 'invalid_parameter_value';
  end if;
  _org := public._create_managed_org(_n, _uid);
  insert into public.platform_operator_log (org_id, actor, action, note)
  values (_org.id, _uid, 'created_managed', nullif(btrim(coalesce(_note, '')), ''));
  return _org;
end $$;
revoke all on function public.platform_create_managed_org(text, text) from public, anon;
grant execute on function public.platform_create_managed_org(text, text) to authenticated;

create or replace function public.approve_inquiry_managed(_inquiry_id uuid, _org_name text default null)
returns public.organizations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid  uuid := auth.uid();
  _inq  public.inquiries;
  _name text;
  _org  public.organizations;
begin
  if _uid is null or not public.is_platform_admin() then
    raise exception '플랫폼 운영자만 승인할 수 있습니다' using errcode = 'insufficient_privilege';
  end if;
  select * into _inq from public.inquiries where id = _inquiry_id for update;
  if _inq.id is null then
    raise exception '문의를 찾을 수 없습니다' using errcode = 'no_data_found';
  end if;
  if _inq.org_id is not null then
    raise exception '이미 조직이 개설된 요청입니다' using errcode = 'invalid_parameter_value';
  end if;
  _name := nullif(btrim(coalesce(_org_name, _inq.company, '')), '');
  if _name is null or _name = '(개인 가입자)' then
    raise exception '조직명(회사·기관명)이 필요합니다' using errcode = 'invalid_parameter_value';
  end if;

  _org := public._create_managed_org(_name, _uid);
  update public.inquiries set status = '완료', org_id = _org.id where id = _inq.id;
  insert into public.platform_operator_log (org_id, actor, action, note)
  values (_org.id, _uid, 'approved_managed', '도입 문의 대행 운영 승인');
  return _org;
end $$;
revoke all on function public.approve_inquiry_managed(uuid, text) from public, anon;
grant execute on function public.approve_inquiry_managed(uuid, text) to authenticated;

-- 운영자 참여/해제. 호출한 운영자 "본인"의 운영 관리자 행만 만들고 지운다.
-- 해제는 운영자 참여로 생긴 행(invited_by = 본인)만 지운다 — 원래부터 그 조직 구성원이었던 역할은 건드리지 않는다.
create or replace function public.platform_set_operator(_org_id uuid, _join boolean, _note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid uuid := auth.uid();
  _n   integer;
begin
  if _uid is null or not public.is_platform_admin() then
    raise exception '플랫폼 운영자만 대행 운영에 참여할 수 있습니다' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.organizations where id = _org_id) then
    raise exception '조직을 찾을 수 없습니다' using errcode = 'no_data_found';
  end if;

  if _join then
    if exists (select 1 from public.org_members
                where org_id = _org_id and user_id = _uid and role in ('org_owner', 'org_admin') and status = 'active') then
      return 'already_admin';
    end if;
    insert into public.org_members (org_id, user_id, role, status, invited_by)
    values (_org_id, _uid, 'org_admin', 'active', _uid)
    on conflict (org_id, user_id, role) do update set status = 'active', invited_by = _uid;
    insert into public.platform_operator_log (org_id, actor, action, note)
    values (_org_id, _uid, 'joined', nullif(btrim(coalesce(_note, '')), ''));
    return 'joined';
  end if;

  delete from public.org_members
   where org_id = _org_id and user_id = _uid and role = 'org_admin' and invited_by = _uid;
  get diagnostics _n = row_count;
  if _n = 0 then
    return 'not_operator';
  end if;
  insert into public.platform_operator_log (org_id, actor, action, note)
  values (_org_id, _uid, 'left', nullif(btrim(coalesce(_note, '')), ''));
  return 'left';
end $$;
revoke all on function public.platform_set_operator(uuid, boolean, text) from public, anon;
grant execute on function public.platform_set_operator(uuid, boolean, text) to authenticated;
