-- report_insights.sql — 0051 검증. 전부 롤백된다.
--   같은 조직 채점 권한자만 읽고, 다른 조직·응시자 본인은 못 읽는다. 사용자는 직접 쓰지 못한다.
--   세션과 다른 조직으로는 저장되지 않는다.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '리포트 분석 검증 실패: %', _msg; end if;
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
    ('51000000-0000-0000-0000-000000000001', 'admin-a@a.test'),
    ('51000000-0000-0000-0000-000000000002', 'applicant-a@a.test'),
    ('51000000-0000-0000-0000-000000000003', 'admin-b@b.test')) v(id, email);
insert into public.organizations (id, slug, name) values
  ('51a00000-0000-0000-0000-000000000001', 'ins-a', 'A사'),
  ('51b00000-0000-0000-0000-000000000001', 'ins-b', 'B사');
insert into public.org_members (org_id, user_id, role, status) values
  ('51a00000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 'org_admin', 'active'),
  ('51a00000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002', 'applicant', 'active'),
  ('51b00000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', 'org_admin', 'active');
insert into public.exams (id, org_id, title, status) values
  ('51e00000-0000-0000-0000-000000000001', '51a00000-0000-0000-0000-000000000001', 'A 회차', 'open');
insert into public.exam_sessions (id, exam_id, org_id, applicant_id, status) values
  ('51500000-0000-0000-0000-000000000001', '51e00000-0000-0000-0000-000000000001', '51a00000-0000-0000-0000-000000000001',
   '51000000-0000-0000-0000-000000000002', 'submitted');

-- 서버(service_role 대신 소유자 권한)로 저장
insert into public.report_insights (org_id, session_id, payload)
values ('51a00000-0000-0000-0000-000000000001', '51500000-0000-0000-0000-000000000001', '{"version":1}');

-- 세션과 다른 조직으로는 저장 불가
select pg_temp.assert(pg_temp.fails($$insert into public.report_insights (org_id, session_id, payload)
  values ('51b00000-0000-0000-0000-000000000001', '51500000-0000-0000-0000-000000000001', '{}')$$),
  '세션 조직과 다른 org_id 거부');

-- A사 관리자: 읽음
select pg_temp.as_user('51000000-0000-0000-0000-000000000001');
select pg_temp.assert((select count(*) from public.report_insights) = 1, 'A사 관리자 읽기');
select pg_temp.assert(pg_temp.fails($$insert into public.report_insights (org_id, session_id, payload)
  values ('51a00000-0000-0000-0000-000000000001', '51500000-0000-0000-0000-000000000001', '{}')$$),
  '관리자도 직접 쓰기 불가');
select pg_temp.assert(pg_temp.fails($$update public.report_insights set payload = '{}'$$) or
  (select count(*) from public.report_insights where payload = '{}'::jsonb) = 0, '관리자 직접 수정 불가');
reset role;

-- 응시자 본인: 면접 질문이 담겨 있으므로 못 읽음
select pg_temp.as_user('51000000-0000-0000-0000-000000000002');
select pg_temp.assert((select count(*) from public.report_insights) = 0, '응시자 본인 읽기 차단');
reset role;

-- B사 관리자: 다른 조직 분석 못 읽음
select pg_temp.as_user('51000000-0000-0000-0000-000000000003');
select pg_temp.assert((select count(*) from public.report_insights) = 0, '타 조직 읽기 차단');
reset role;

-- 세션이 지워지면 분석도 지워진다
delete from public.exam_sessions where id = '51500000-0000-0000-0000-000000000001';
select pg_temp.assert((select count(*) from public.report_insights) = 0, '세션 삭제 시 함께 삭제');

select '✅ 리포트 분석 검증 통과';
rollback;
