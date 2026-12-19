-- answer_trap_checks.sql — 0052 검증. 전부 롤백된다.
--   판단력 문항 6개·자료·세트가 들어갔다. 함정 대조 결과는 같은 조직 채점 권한자만 읽고,
--   응시자 본인(정답이 드러남)·다른 조직은 못 읽는다. 사용자는 직접 쓰지 못한다.
--   답안·세션·문항·조직이 어긋난 행은 저장되지 않는다.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '함정 대조 검증 실패: %', _msg; end if;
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

-- 시드: 판단력 문항 6개, 자료, 세트, 역량 매핑, 정답 대조 키
select pg_temp.assert((select count(*) from public.questions where org_id is null and code like 'JDG-%') = 6, '판단력 문항 6개');
select pg_temp.assert((select count(*) from public.questions q where q.code like 'JDG-%'
  and jsonb_array_length(q.answer_key -> 'trap_check' -> 'traps') >= 5
  and jsonb_array_length(q.answer_key -> 'trap_check' -> 'non_errors') >= 3) = 6, '문항마다 함정 5개·정상 정보 3개 이상');
select pg_temp.assert(not exists (select 1 from public.questions q where q.code like 'JDG-%'
  and not exists (select 1 from public.question_fixtures f where f.question_id = q.id)), '문항마다 자료가 있다');
select pg_temp.assert((select count(*) from public.question_set_items i join public.question_sets s on s.id = i.set_id
  where s.org_id is null and s.code = 'ai-judgment') = 6, 'ai-judgment 세트에 6문항');
select pg_temp.assert((select count(*) from public.question_competencies c join public.questions q on q.id = c.question_id
  where q.code like 'JDG-%') = 6, '역량 매핑');
select pg_temp.assert((select count(distinct q.answer_key -> 'meta' ->> 'sector') from public.questions q
  where q.code like 'JDG-%') = 3, '기업·공공·공통 분야가 모두 있다');

insert into auth.users (id, email, instance_id, aud, role)
select v.id::uuid, v.email, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated'
  from (values
    ('52000000-0000-0000-0000-000000000001', 'admin-a@a.test'),
    ('52000000-0000-0000-0000-000000000002', 'applicant-a@a.test'),
    ('52000000-0000-0000-0000-000000000003', 'admin-b@b.test')) v(id, email);
insert into public.organizations (id, slug, name) values
  ('52a00000-0000-0000-0000-000000000001', 'trap-a', 'A사'),
  ('52b00000-0000-0000-0000-000000000001', 'trap-b', 'B사');
insert into public.org_members (org_id, user_id, role, status) values
  ('52a00000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', 'org_admin', 'active'),
  ('52a00000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000002', 'applicant', 'active'),
  ('52b00000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000003', 'org_admin', 'active');
insert into public.exams (id, org_id, title, status) values
  ('52e00000-0000-0000-0000-000000000001', '52a00000-0000-0000-0000-000000000001', 'A 회차', 'open'),
  ('52e00000-0000-0000-0000-000000000002', '52b00000-0000-0000-0000-000000000001', 'B 회차', 'open');
insert into public.exam_sessions (id, exam_id, org_id, applicant_id, status) values
  ('52500000-0000-0000-0000-000000000001', '52e00000-0000-0000-0000-000000000001', '52a00000-0000-0000-0000-000000000001',
   '52000000-0000-0000-0000-000000000002', 'submitted'),
  ('52500000-0000-0000-0000-000000000002', '52e00000-0000-0000-0000-000000000002', '52b00000-0000-0000-0000-000000000001',
   '52000000-0000-0000-0000-000000000003', 'submitted');
insert into public.answers (id, org_id, session_id, question_id, content)
select '52d00000-0000-0000-0000-000000000001', '52a00000-0000-0000-0000-000000000001', '52500000-0000-0000-0000-000000000001', q.id, ''
  from public.questions q where q.org_id is null and q.code = 'JDG-B1';
insert into public.answers (id, org_id, session_id, question_id, content)
select '52d00000-0000-0000-0000-000000000002', '52b00000-0000-0000-0000-000000000001', '52500000-0000-0000-0000-000000000002', q.id, ''
  from public.questions q where q.org_id is null and q.code = 'JDG-B1';

-- 서버(ai-grade, service_role 대신 소유자 권한)로 저장
insert into public.answer_trap_checks (org_id, session_id, question_id, answer_id, payload)
select '52a00000-0000-0000-0000-000000000001', '52500000-0000-0000-0000-000000000001', q.id, '52d00000-0000-0000-0000-000000000001', '{"total":5}'
  from public.questions q where q.org_id is null and q.code = 'JDG-B1';
insert into public.answer_trap_checks (org_id, session_id, question_id, answer_id, payload)
select '52b00000-0000-0000-0000-000000000001', '52500000-0000-0000-0000-000000000002', q.id, '52d00000-0000-0000-0000-000000000002', '{"total":5}'
  from public.questions q where q.org_id is null and q.code = 'JDG-B1';

-- 답안·세션·문항·조직이 어긋나면 저장 불가
select pg_temp.assert(pg_temp.fails($$insert into public.answer_trap_checks (org_id, session_id, question_id, answer_id, payload)
  select '52b00000-0000-0000-0000-000000000001', '52500000-0000-0000-0000-000000000001', q.id, '52d00000-0000-0000-0000-000000000001', '{}'
    from public.questions q where q.org_id is null and q.code = 'JDG-B1'
  on conflict (answer_id) do update set payload = excluded.payload$$, '%일치하지%'), '다른 조직으로 저장 거부');
select pg_temp.assert(pg_temp.fails($$update public.answer_trap_checks
  set question_id = (select id from public.questions where org_id is null and code = 'JDG-B2')
  where answer_id = '52d00000-0000-0000-0000-000000000001'$$, '%일치하지%'), '다른 문항으로 바꾸기 거부');

-- A사 관리자: 자기 조직 것만 읽음, 직접 쓰기 불가
select pg_temp.as_user('52000000-0000-0000-0000-000000000001');
select pg_temp.assert((select count(*) from public.answer_trap_checks) = 1, 'A사 관리자는 A사 것 1건만');
select pg_temp.assert(pg_temp.fails($$insert into public.answer_trap_checks (org_id, session_id, question_id, answer_id, payload)
  select '52a00000-0000-0000-0000-000000000001', '52500000-0000-0000-0000-000000000001', q.id, '52d00000-0000-0000-0000-000000000001', '{}'
    from public.questions q where q.org_id is null and q.code = 'JDG-B1'$$), '관리자 직접 쓰기 불가');
select pg_temp.assert(pg_temp.fails($$delete from public.answer_trap_checks$$) or
  (select count(*) from public.answer_trap_checks) = 1, '관리자 직접 삭제 불가');
reset role;

-- 응시자 본인: 자기 답안은 읽어도 함정 대조 결과는 못 읽음
select pg_temp.as_user('52000000-0000-0000-0000-000000000002');
select pg_temp.assert((select count(*) from public.answers where id = '52d00000-0000-0000-0000-000000000001') = 1, '응시자는 자기 답안을 읽는다(전제)');
select pg_temp.assert((select count(*) from public.answer_trap_checks) = 0, '응시자는 함정 대조 결과를 못 읽음');
reset role;

-- B사 관리자: B사 것만
select pg_temp.as_user('52000000-0000-0000-0000-000000000003');
select pg_temp.assert((select count(*) from public.answer_trap_checks) = 1
  and (select org_id from public.answer_trap_checks) = '52b00000-0000-0000-0000-000000000001', 'B사 관리자는 B사 것만');
reset role;

-- 답안이 지워지면 함께 지워진다
delete from public.answers where id = '52d00000-0000-0000-0000-000000000001';
select pg_temp.assert(not exists (select 1 from public.answer_trap_checks where answer_id = '52d00000-0000-0000-0000-000000000001'), '답안 삭제 시 함께 삭제');

select '✅ 판단력 문항·함정 대조 검증 통과';
rollback;
