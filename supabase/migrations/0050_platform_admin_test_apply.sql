-- 0050_platform_admin_test_apply.sql
-- 플랫폼 운영자가 테스트 회차를 조직 가입 없이 응시해 볼 수 있게 한다.
--
-- 문제: 응시자 화면은 슈퍼관리자에게 "중복 신청 허용"이라고 안내하지만, apply_open_exam 은
--       조직 구성원만 받았다. 운영자가 미리보기 체험 회차를 열면 "이 조직의 구성원만…"으로 막혔다.
-- 결정:
--   * 테스트 회차(is_test_mode)에 한해 플랫폼 운영자는 구성원이 아니어도 신청할 수 있다.
--     테스트 회차는 응시권을 차감하지 않고(0044) 통계에서도 빠지므로 고객 조직에 영향이 없다.
--   * 테스트 회차는 원래 "재응시 허용" 회차다(0037 주석). 끝난 세션이 있어도 새 세션을 만든다.
--   * 실제 회차(is_test_mode=false)는 지금처럼 구성원만 신청할 수 있다. 운영자가 고객 회차에
--     응시하려면 대행 운영(0049)의 "운영자로 참여"로 구성원이 되어야 한다.
begin;

create or replace function public.apply_open_exam(_exam_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _uid     uuid := auth.uid();
  _exam    public.exams;
  _session public.exam_sessions;
  _test    boolean;
begin
  if _uid is null then
    raise exception '인증이 필요합니다' using errcode = 'insufficient_privilege';
  end if;

  select * into _exam from public.exams where id = _exam_id;
  if _exam.id is null then
    raise exception '회차를 찾을 수 없습니다' using errcode = 'no_data_found';
  end if;
  _test := coalesce(_exam.is_test_mode, false);

  if not exists (
    select 1 from public.org_members m
     where m.org_id = _exam.org_id and m.user_id = _uid and m.status = 'active'
  ) then
    if not (_test and public.is_platform_admin()) then
      raise exception '이 조직의 구성원만 신청할 수 있습니다. 받은 응시코드가 있다면 응시코드로 들어와 주세요.'
        using errcode = 'insufficient_privilege';
    end if;
    -- RLS 가 조직 멤버십 위에 서 있어서 멤버십이 없으면 대기실·문항이 빈 화면이 된다(0044 주석).
    -- 초대코드 경로와 같이 applicant 역할만 준다 — 이 역할로는 자기 세션만 보인다.
    insert into public.org_members (org_id, user_id, role, status)
    values (_exam.org_id, _uid, 'applicant', 'active')
    on conflict (org_id, user_id, role) do update
      set status = 'active'
    where public.org_members.status <> 'active';
  end if;

  if _exam.status <> 'open' then
    raise exception '이 회차는 현재 응시할 수 없습니다' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(_exam.registration_mode, 'open') not in ('open', 'hybrid') then
    raise exception '이 시험은 응시코드가 필요합니다' using errcode = 'invalid_parameter_value';
  end if;

  select * into _session
  from public.exam_sessions
  where exam_id = _exam_id and applicant_id = _uid and status in ('waiting', 'in_progress')
  order by created_at desc
  limit 1;
  if _session.id is not null then
    return _session.id;
  end if;

  if not _test and exists (select 1 from public.exam_sessions where exam_id = _exam_id and applicant_id = _uid) then
    raise exception '이미 응시한 시험입니다. 재응시는 담당자에게 요청해 주세요.'
      using errcode = 'invalid_parameter_value';
  end if;

  insert into public.exam_sessions (exam_id, applicant_id)
  values (_exam_id, _uid)
  returning * into _session;   -- org_id 는 exam_sessions_inherit_org 가 채운다

  -- 새 응시 1건 = 응시권 1명분(0044). 테스트 회차는 함수 안에서 차감하지 않는다.
  perform public.consume_seat_for_session(_session.id);

  return _session.id;
end $$;

comment on function public.apply_open_exam(uuid) is
  '공개·혼합 회차에 조직 구성원이 스스로 응시 신청한다. 진행 중 세션이 있으면 재사용한다. '
  '테스트 회차는 재응시를 허용하고, 플랫폼 운영자는 구성원이 아니어도 신청할 수 있다(0050).';

revoke all on function public.apply_open_exam(uuid) from public, anon;
grant execute on function public.apply_open_exam(uuid) to authenticated;

commit;
