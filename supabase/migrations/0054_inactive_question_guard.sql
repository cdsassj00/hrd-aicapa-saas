-- 0054_inactive_question_guard.sql
-- 설계 §5-3: 비활성 문항은 고객사가 새로 출제할 수 없다. 이미 들어간 문항의 순서 변경은 허용.
--
-- check_exam_question()(0007)을 그대로 두고 두 가지만 더한다.
--   1) 문항 조회에 is_active 를 함께 읽는다.
--   2) 새로 출제(INSERT 또는 문항 교체 UPDATE — question_id 가 바뀌는 경우)일 때,
--      플랫폼 관리자가 아니면 비활성 문항을 거절한다.
--      question_id 가 그대로인 UPDATE(순서·배점 변경)는 막지 않는다 — 나중에 비활성이 된 문항이 들어 있는
--      회차를 고객사 관리자가 다시 저장해도 실패하면 안 되기 때문이다.
-- 트리거(exam_questions_check)는 0007 것을 그대로 쓴다.

create or replace function public.check_exam_question()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare _exam_org uuid; _q record;
begin
  select org_id into _exam_org from public.exams where id = new.exam_id;
  if _exam_org is null then
    raise exception 'org_id 상속 실패: 존재하지 않는 회차 %', new.exam_id
      using errcode = 'foreign_key_violation';
  end if;

  select org_id, visibility, is_active into _q from public.questions where id = new.question_id;
  if not found then
    raise exception '존재하지 않는 문항입니다' using errcode = 'foreign_key_violation';
  end if;

  if _q.visibility = 'org' and _q.org_id is distinct from _exam_org then
    raise exception '다른 조직의 문항은 출제할 수 없습니다' using errcode = 'insufficient_privilege';
  end if;

  if _q.visibility = 'licensed' and not exists (
    select 1 from public.question_set_items i
    join public.question_licenses l on l.set_id = i.set_id
    where i.question_id = new.question_id and l.org_id = _exam_org
      and (l.expires_at is null or l.expires_at > now())
  ) then
    raise exception '라이선스가 없는 문항입니다' using errcode = 'insufficient_privilege';
  end if;

  if (tg_op = 'INSERT' or new.question_id is distinct from old.question_id)
     and not coalesce(_q.is_active, true) and not public.is_platform_admin() then
    raise exception '비활성 문항은 출제할 수 없습니다' using errcode = 'insufficient_privilege';
  end if;

  new.org_id := _exam_org;
  return new;
end $$;

revoke all on function public.check_exam_question() from public, anon, authenticated;
