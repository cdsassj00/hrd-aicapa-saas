-- inactive_question_guard.sql — 0054 검증. 전부 롤백된다.
--   비활성 문항은 고객사 관리자가 회차에 새로 넣을 수 없다(INSERT 차단).
--   활성 문항은 넣을 수 있고, 플랫폼 관리자는 비활성도 넣을 수 있다.
--   이미 들어간 비활성 문항의 순서 변경(UPDATE)은 막지 않는다.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '비활성 문항 가드 검증 실패: %', _msg; end if;
end $$;

insert into auth.users (id, email, instance_id, aud, role) values
  ('54000000-0000-0000-0000-000000000001', 'admin@guard.test',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('54000000-0000-0000-0000-000000000002', 'platform@guard.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

insert into public.organizations (id, slug, name) values ('54a00000-0000-0000-0000-000000000001', 'guard-a', 'A사');
insert into public.org_members (org_id, user_id, role) values
  ('54a00000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', 'org_admin');
insert into public.platform_admins (user_id) values ('54000000-0000-0000-0000-000000000002');

insert into public.exams (id, org_id, title, status)
  values ('54e00000-0000-0000-0000-000000000001', '54a00000-0000-0000-0000-000000000001', '가드 회차', 'draft');

insert into public.questions (id, org_id, visibility, type, content, is_active) values
  ('54b00000-0000-0000-0000-000000000001', null, 'platform', 'multiple_choice', '활성 문항', true),
  ('54b00000-0000-0000-0000-000000000002', null, 'platform', 'multiple_choice', '비활성 문항', false);

-- 1. 고객사 관리자: 비활성 문항 INSERT 는 막힌다
set local role authenticated;
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000001","role":"authenticated"}';

do $$
declare _blocked boolean := false; _msg text;
begin
  begin
    insert into public.exam_questions (exam_id, question_id)
    values ('54e00000-0000-0000-0000-000000000001', '54b00000-0000-0000-0000-000000000002');
  exception when insufficient_privilege then
    _blocked := true; _msg := sqlerrm;
  end;
  perform pg_temp.assert(_blocked and _msg like '%비활성%', '고객사 관리자는 비활성 문항을 새로 출제할 수 없다');
end $$;

-- 2. 고객사 관리자: 활성 문항 INSERT 는 된다
insert into public.exam_questions (exam_id, question_id)
values ('54e00000-0000-0000-0000-000000000001', '54b00000-0000-0000-0000-000000000001');
select pg_temp.assert((select count(*) from public.exam_questions
  where exam_id = '54e00000-0000-0000-0000-000000000001') = 1, '활성 문항은 출제된다');

-- 2-b. 고객사 관리자: 기존 행의 question_id 를 비활성 문항으로 바꾸는 UPDATE 도 막힌다
do $$
declare _blocked boolean := false; _msg text;
begin
  begin
    update public.exam_questions set question_id = '54b00000-0000-0000-0000-000000000002'
     where exam_id = '54e00000-0000-0000-0000-000000000001' and question_id = '54b00000-0000-0000-0000-000000000001';
  exception when insufficient_privilege then
    _blocked := true; _msg := sqlerrm;
  end;
  perform pg_temp.assert(_blocked and _msg like '%비활성%', '문항 교체 UPDATE 로 비활성 문항을 넣을 수 없다');
end $$;

-- 3. 플랫폼 관리자: 비활성 문항도 INSERT 된다
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000002","role":"authenticated"}';
insert into public.exam_questions (exam_id, question_id)
values ('54e00000-0000-0000-0000-000000000001', '54b00000-0000-0000-0000-000000000002');
select pg_temp.assert((select count(*) from public.exam_questions
  where exam_id = '54e00000-0000-0000-0000-000000000001') = 2, '플랫폼 관리자는 비활성 문항을 출제할 수 있다');

-- 4. 고객사 관리자: 이미 들어간 비활성 문항의 순서 변경(UPDATE)은 된다
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.exam_questions set order_num = 9
 where exam_id = '54e00000-0000-0000-0000-000000000001' and question_id = '54b00000-0000-0000-0000-000000000002';
select pg_temp.assert((select order_num from public.exam_questions
  where exam_id = '54e00000-0000-0000-0000-000000000001' and question_id = '54b00000-0000-0000-0000-000000000002') = 9,
  '이미 들어간 비활성 문항의 순서 변경은 허용된다');

select '✅ 비활성 문항 출제 가드 통과';
rollback;
