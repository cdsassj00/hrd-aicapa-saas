-- chain_questions.sql — 0053 검증. 전부 롤백된다.
--   연속 과제 3문항이 같은 작업 공간 묶음으로 들어갔고, 단계마다 자료가 있으며, 세트·역량에 연결됐다.
--   같은 응시에서 여러 단계의 작업 공간 기록이 한 샌드박스를 가리킬 수 있다(sandbox_id 는 유일하지 않다).
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '연속 과제 검증 실패: %', _msg; end if;
end $$;

select pg_temp.assert((select count(*) from public.questions where org_id is null and code like 'CHN-%') = 3, '연속 과제 3문항');
select pg_temp.assert((select count(distinct answer_key -> 'meta' ->> 'workspace_group') from public.questions
  where org_id is null and code like 'CHN-%') = 1, '세 문항이 같은 작업 공간 묶음');
select pg_temp.assert(not exists (select 1 from public.questions q where q.code like 'CHN-%'
  and not exists (select 1 from public.question_fixtures f where f.question_id = q.id)), '단계마다 자료가 있다');
select pg_temp.assert((select count(*) from public.question_fixtures f join public.questions q on q.id = f.question_id
  where q.code like 'CHN-%') = (select count(distinct f.path) from public.question_fixtures f join public.questions q on q.id = f.question_id
  where q.code like 'CHN-%'), '단계끼리 자료 파일 이름이 겹치지 않는다(같은 폴더)');
select pg_temp.assert((select count(*) from public.question_set_items i join public.question_sets s on s.id = i.set_id
  where s.org_id is null and s.code = 'ai-chain-ops') = 3, 'ai-chain-ops 세트에 3문항');
select pg_temp.assert((select count(*) from public.question_competencies c join public.questions q on q.id = c.question_id
  where q.code like 'CHN-%') = 3, '역량 매핑');

-- 같은 응시의 두 단계가 한 샌드박스를 가리킬 수 있다
insert into public.organizations (id, slug, name) values ('53a00000-0000-0000-0000-000000000001', 'chain-a', 'A사');
insert into auth.users (id, email, instance_id, aud, role) values
  ('53000000-0000-0000-0000-000000000001', 'applicant@chain.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
insert into public.exams (id, org_id, title, status) values ('53e00000-0000-0000-0000-000000000001', '53a00000-0000-0000-0000-000000000001', '연속 과제 회차', 'open');
insert into public.exam_sessions (id, exam_id, org_id, applicant_id, status) values
  ('53500000-0000-0000-0000-000000000001', '53e00000-0000-0000-0000-000000000001', '53a00000-0000-0000-0000-000000000001',
   '53000000-0000-0000-0000-000000000001', 'in_progress');
insert into public.exam_agent_sessions (session_id, org_id, question_id, sandbox_id, sandbox_provider, status)
select '53500000-0000-0000-0000-000000000001', '53a00000-0000-0000-0000-000000000001', q.id, 'sbx-shared', 'e2b', 'active'
  from public.questions q where q.org_id is null and q.code in ('CHN-01', 'CHN-02');
select pg_temp.assert((select count(*) from public.exam_agent_sessions where sandbox_id = 'sbx-shared') = 2, '두 단계가 한 샌드박스');

select '✅ 연속 과제 검증 통과';
rollback;
