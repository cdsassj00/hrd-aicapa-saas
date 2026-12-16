-- managed_operation.sql — 대행 운영(0049) 검증. 전부 롤백된다.
--   권한(운영자만), 대행 조직 생성, 문의 대행 승인, 참여/해제(본인 행만), 이력 공개 범위, 직접 쓰기 차단
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '대행 운영 검증 실패: %', _msg; end if;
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
    ('44444444-4444-4444-4444-444444444444', 'ops@platform.test'),
    ('33333333-3333-3333-3333-333333333333', 'owner-b@b.test'),
    ('66666666-6666-6666-6666-666666666666', 'owner-c@c.test')) v(id, email);
insert into public.platform_admins (user_id) values ('44444444-4444-4444-4444-444444444444');
insert into public.organizations (id, slug, name) values
  ('bbbbbbbb-0000-0000-0000-000000000002', 'mo-b', '고객사 B'),
  ('cccccccc-0000-0000-0000-000000000003', 'mo-c', '고객사 C');
insert into public.org_members (org_id, user_id, role) values
  ('bbbbbbbb-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'org_owner'),
  ('cccccccc-0000-0000-0000-000000000003', '66666666-6666-6666-6666-666666666666', 'org_owner'),
  -- 운영자가 원래부터 C 의 소유자(예: 미리보기 조직) — 해제가 이 역할을 지우면 안 된다
  ('cccccccc-0000-0000-0000-000000000003', '44444444-4444-4444-4444-444444444444', 'org_owner');
insert into public.inquiries (id, company, email, contact_name, inquiry_type) values
  ('a1000000-0000-0000-0000-000000000001', '청주대학교', 'nobody@cju.test', '담당자', '도입 문의');

-- ── 권한: 운영자가 아니면 전부 거부 ──
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.assert(pg_temp.fails($$select public.platform_create_managed_org('X')$$, '%플랫폼 운영자만%'), 'M1 고객사 소유자는 대행 조직 생성 불가');
select pg_temp.assert(pg_temp.fails($$select public.platform_set_operator('cccccccc-0000-0000-0000-000000000003', true)$$, '%플랫폼 운영자만%'), 'M1 다른 조직 참여 불가');
select pg_temp.assert(pg_temp.fails($$select public.approve_inquiry_managed('a1000000-0000-0000-0000-000000000001')$$, '%플랫폼 운영자만%'), 'M1 문의 승인 불가');
reset role;

-- ── 대행 운영 조직 만들기 ──
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
create temp table m2 as select * from public.platform_create_managed_org('  한빛상사  ', '12월 계약');
select pg_temp.assert((select name = '한빛상사' and operation_mode = 'managed' and seat_enforced from m2), 'M2 대행 조직 생성(이름 정리·대행 표시·과금 대상)');
select pg_temp.assert((select id from m2) = any (public.user_org_ids()), 'M2 운영자 화면 조직 목록에 들어감');
select pg_temp.assert(public.is_org_admin((select id from m2)), 'M2 운영자가 운영 관리자');
select pg_temp.assert(not public.has_org_role((select id from m2), 'org_owner'), 'M2 소유자(계약 주체)로는 넣지 않음');
select pg_temp.assert(
  (select count(*) from public.seat_ledger where org_id = (select id from m2)) = 0, 'M2 무료 체험분 없음(계약 수량은 지급으로)');
select pg_temp.assert(
  (select action = 'created_managed' and note = '12월 계약' from public.platform_operator_log where org_id = (select id from m2)), 'M2 이력');
select pg_temp.assert(pg_temp.fails($$select public.platform_create_managed_org('   ')$$, '%조직명%'), 'M2 빈 이름 거부');
insert into public.exams (org_id, title) select id, '대행 운영 시험' from m2;   -- 운영 작업 가능
select pg_temp.assert((select count(*) from public.exams where org_id = (select id from m2)) = 1, 'M2 대행 조직에 시험 생성');

-- ── 문의를 대행 운영으로 승인(요청자 계정 없어도 됨) ──
create temp table m3 as select * from public.approve_inquiry_managed('a1000000-0000-0000-0000-000000000001', null);
select pg_temp.assert((select name = '청주대학교' and operation_mode = 'managed' from m3), 'M3 회사명으로 대행 조직');
select pg_temp.assert(
  (select status = '완료' and org_id = (select id from m3) from public.inquiries where id = 'a1000000-0000-0000-0000-000000000001'), 'M3 문의 완료·조직 연결');
select pg_temp.assert(
  (select array_agg(user_id::text || ':' || role::text) from public.org_members where org_id = (select id from m3))
  = array['44444444-4444-4444-4444-444444444444:org_admin'], 'M3 구성원은 운영자 1명뿐(요청자 계정 불필요)');
select pg_temp.assert(pg_temp.fails($$select public.approve_inquiry_managed('a1000000-0000-0000-0000-000000000001')$$, '%이미 조직이 개설된%'), 'M3 두 번 승인 불가');

-- ── 기존 고객 조직 참여/해제 ──
select pg_temp.assert(not public.is_org_admin('bbbbbbbb-0000-0000-0000-000000000002'), 'M4 참여 전에는 관리자 아님');
select pg_temp.assert(public.platform_set_operator('bbbbbbbb-0000-0000-0000-000000000002', true, '시험 세팅 대행') = 'joined', 'M4 참여');
select pg_temp.assert(public.is_org_admin('bbbbbbbb-0000-0000-0000-000000000002'), 'M4 참여 후 운영 관리자');
select pg_temp.assert(public.platform_set_operator('bbbbbbbb-0000-0000-0000-000000000002', true) = 'already_admin', 'M4 중복 참여는 무변경');
select pg_temp.assert(public.platform_set_operator('bbbbbbbb-0000-0000-0000-000000000002', false) = 'left', 'M5 해제');
select pg_temp.assert(not public.is_org_admin('bbbbbbbb-0000-0000-0000-000000000002'), 'M5 해제 후 권한 없음');
select pg_temp.assert(public.platform_set_operator('bbbbbbbb-0000-0000-0000-000000000002', false) = 'not_operator', 'M5 이미 해제');
select pg_temp.assert(public.platform_set_operator('cccccccc-0000-0000-0000-000000000003', false) = 'not_operator', 'M6 원래 소유자 역할은 해제가 지우지 않음');
select pg_temp.assert(public.has_org_role('cccccccc-0000-0000-0000-000000000003', 'org_owner'), 'M6 소유자 유지');
select pg_temp.assert(pg_temp.fails($$select public.platform_set_operator('00000000-0000-0000-0000-000000000000', true)$$, '%찾을 수 없습니다%'), 'M7 없는 조직');
select pg_temp.assert(pg_temp.fails($$insert into public.platform_operator_log (org_id, action) values ('bbbbbbbb-0000-0000-0000-000000000002', 'joined')$$, '%permission denied%'),
  'M8 이력 직접 쓰기 불가');
reset role;

-- ── 이력 공개 범위: 고객사 B 소유자는 자기 조직 이력만 ──
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.assert(
  (select array_agg(action order by created_at, action) from public.platform_operator_log) = array['joined', 'left'],
  'M9 고객사는 자기 조직 운영자 출입 이력을 본다(다른 조직 이력은 안 보임)');
reset role;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.assert((select count(*) from public.platform_operator_log) = 0, 'M9 C 소유자는 B·대행 조직 이력을 못 봄');
reset role;

select '✅ 대행 운영 테스트 통과' as result;
rollback;
