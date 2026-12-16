-- test_exam_apply.sql — 0050 검증. 전부 롤백된다.
--   운영자는 테스트 회차만 조직 가입 없이 신청(applicant 멤버십 부여, 응시권 차감 없음, 재응시 허용)
--   실제 회차는 운영자도 구성원이 아니면 막히고, 일반 사용자는 테스트 회차도 막힌다
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '테스트 회차 신청 검증 실패: %', _msg; end if;
end $$;
create or replace function pg_temp.fails(_sql text, _like text default '%') returns boolean language plpgsql as $$
begin
  execute _sql;
  return false;
exception when others then
  return sqlerrm like _like;
end $$;
create or replace function pg_temp.as_user(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

insert into auth.users (id, email, instance_id, aud, role)
select v.id::uuid, v.email, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated'
  from (values
    ('47000000-0000-0000-0000-000000000001', 'ops@platform.test'),
    ('47000000-0000-0000-0000-000000000002', 'stranger@x.test')) v(id, email);
insert into public.platform_admins (user_id) values ('47000000-0000-0000-0000-000000000001');
insert into public.organizations (id, slug, name, seat_enforced) values
  ('e7000000-0000-0000-0000-000000000001', 'preview-t', '미리보기 체험 조직', true);
insert into public.exams (id, org_id, title, status, is_test_mode, registration_mode) values
  ('e7100000-0000-0000-0000-000000000001', 'e7000000-0000-0000-0000-000000000001', '체험 회차', 'open', true, 'open'),
  ('e7100000-0000-0000-0000-000000000002', 'e7000000-0000-0000-0000-000000000001', '실제 회차', 'open', false, 'open');

-- ── 운영자: 테스트 회차는 구성원이 아니어도 신청된다 ──
select pg_temp.as_user('47000000-0000-0000-0000-000000000001');
create temp table s1 as select public.apply_open_exam('e7100000-0000-0000-0000-000000000001') as id;
reset role;
select pg_temp.assert((select id from s1) is not null, '운영자 테스트 회차 신청');
select pg_temp.assert(exists (
  select 1 from public.org_members
   where org_id = 'e7000000-0000-0000-0000-000000000001' and user_id = '47000000-0000-0000-0000-000000000001'
     and role = 'applicant' and status = 'active'), 'applicant 멤버십 부여(대기실·문항 RLS 통과용)');
select pg_temp.assert(not exists (
  select 1 from public.org_members
   where org_id = 'e7000000-0000-0000-0000-000000000001' and user_id = '47000000-0000-0000-0000-000000000001'
     and role <> 'applicant'), '관리 역할은 주지 않음');
select pg_temp.assert(not exists (select 1 from public.seat_ledger where org_id = 'e7000000-0000-0000-0000-000000000001'),
  '테스트 회차는 응시권 차감 없음(응시권 0이어도 신청됨)');

-- 진행 중 세션이 있으면 같은 세션을 돌려준다
select pg_temp.as_user('47000000-0000-0000-0000-000000000001');
select pg_temp.assert(public.apply_open_exam('e7100000-0000-0000-0000-000000000001') = (select id from s1), '진행 중 세션 재사용');
reset role;

-- 끝난 뒤에도 테스트 회차는 다시 신청할 수 있다(재응시 허용)
update public.exam_sessions set status = 'submitted' where id = (select id from s1);
select pg_temp.as_user('47000000-0000-0000-0000-000000000001');
create temp table s2 as select public.apply_open_exam('e7100000-0000-0000-0000-000000000001') as id;
reset role;
select pg_temp.assert((select id from s2) <> (select id from s1), '테스트 회차 재응시 → 새 세션');

-- ── 운영자라도 실제 회차는 구성원(applicant 아님)이 아니면… applicant 멤버십이 이미 생겼으므로
--    여기서는 새 조직으로 따로 확인한다 ──
insert into public.organizations (id, slug, name) values ('e7000000-0000-0000-0000-000000000002', 'cust-t', '고객사');
insert into public.exams (id, org_id, title, status, is_test_mode, registration_mode) values
  ('e7100000-0000-0000-0000-000000000003', 'e7000000-0000-0000-0000-000000000002', '고객 실제 회차', 'open', false, 'open'),
  ('e7100000-0000-0000-0000-000000000004', 'e7000000-0000-0000-0000-000000000002', '고객 체험 회차', 'open', true, 'open');
select pg_temp.as_user('47000000-0000-0000-0000-000000000001');
select pg_temp.assert(pg_temp.fails($$select public.apply_open_exam('e7100000-0000-0000-0000-000000000003')$$, '이 조직의 구성원만%'),
  '운영자도 실제 회차는 구성원이 아니면 거부');
reset role;
select pg_temp.assert(not exists (select 1 from public.org_members where org_id = 'e7000000-0000-0000-0000-000000000002'),
  '거부된 신청은 멤버십을 남기지 않음');

-- ── 일반 사용자는 테스트 회차도 구성원이 아니면 거부 ──
select pg_temp.as_user('47000000-0000-0000-0000-000000000002');
select pg_temp.assert(pg_temp.fails($$select public.apply_open_exam('e7100000-0000-0000-0000-000000000004')$$, '이 조직의 구성원만%'),
  '일반 사용자는 테스트 회차도 거부');
reset role;

-- ── 구성원의 실제 회차는 기존처럼 재응시 불가 ──
insert into public.org_members (org_id, user_id, role) values
  ('e7000000-0000-0000-0000-000000000002', '47000000-0000-0000-0000-000000000002', 'applicant');
select pg_temp.as_user('47000000-0000-0000-0000-000000000002');
create temp table s3 as select public.apply_open_exam('e7100000-0000-0000-0000-000000000003') as id;
reset role;
update public.exam_sessions set status = 'submitted' where id = (select id from s3);
select pg_temp.as_user('47000000-0000-0000-0000-000000000002');
select pg_temp.assert(pg_temp.fails($$select public.apply_open_exam('e7100000-0000-0000-0000-000000000003')$$, '이미 응시한 시험%'),
  '실제 회차 재응시는 여전히 막힘');
reset role;

select '테스트 회차 신청 검증 통과' as result;
rollback;
