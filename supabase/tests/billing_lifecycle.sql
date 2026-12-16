-- billing_lifecycle.sql — 결제 생애주기(0048) 검증. 전부 롤백되므로 DB 상태는 변하지 않는다.
--
-- 다루는 것
--   R: 자동 재결제 — 선점·임대·재개·확정·중복 확정·중복 행 차단·월말 기준일
--   F: 재결제 실패 — 연체 전환·재시도 간격·3회 실패 후 종료
--   C: 해지 예약 — 권한(타 조직·응시자 차단)·예약/취소·기간 보장·이후 청구 차단·진행 중 거절
--   U: Pro 포함 10명 집계 — 순번·초과·중복·테스트 모드·주기 경계·응시권 장부 무변경
--   S/B: 토스 취소·환불 반영 — 부분/전액·중복·순서 역전·사용된 응시권·불일치·PENDING 확정·이상 탐지
--   P: 권한 — service_role 전용 함수, 타 테넌트 읽기 차단
--
-- 실행: psql -v ON_ERROR_STOP=1 -f supabase/tests/billing_lifecycle.sql

\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.assert(_cond boolean, _msg text) returns void language plpgsql as $$
begin
  if _cond is not true then raise exception '결제 검증 실패: %', _msg; end if;
end $$;

-- 실패해야 하는 문장. 실패하면 true, (실패하지 않으면) false. 에러 메시지 일부를 확인할 수 있다.
-- 다른 조직 행이 "안 보이는지" 센다. 테이블 권한 자체가 없으면(이미지마다 기본 GRANT 가 다르다)
-- 그 역시 볼 수 없다는 뜻이므로 0 으로 본다. 다른 오류는 그대로 올린다.
create or replace function pg_temp.visible_count(_sql text) returns bigint language plpgsql as $$
declare _n bigint;
begin
  execute _sql into _n;
  return _n;
exception when insufficient_privilege then
  return 0;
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

-- ── 픽스처 ──────────────────────────────────────────────────────────────
insert into auth.users (id, email, instance_id, aud, role)
select v.id::uuid, v.email, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated'
  from (values
    ('11111111-1111-1111-1111-111111111111', 'owner-a@a.test'),
    ('22222222-2222-2222-2222-222222222222', 'admin-a@a.test'),
    ('33333333-3333-3333-3333-333333333333', 'owner-b@b.test'),
    ('44444444-4444-4444-4444-444444444444', 'ops@platform.test'),
    ('55555555-5555-5555-5555-555555555555', 'applicant-a@a.test')) v(id, email);

insert into public.organizations (id, slug, name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'org-a', 'A'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'org-b', 'B'),
  ('cccccccc-0000-0000-0000-000000000003', 'org-c', 'C'),
  ('dddddddd-0000-0000-0000-000000000004', 'org-d', 'D'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'org-e', 'E');

insert into public.org_members (org_id, user_id, role) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'org_owner'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'org_admin'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'applicant'),
  ('bbbbbbbb-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'org_owner'),
  ('cccccccc-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'org_owner');
insert into public.platform_admins (user_id) values ('44444444-4444-4444-4444-444444444444');

-- A·B: 2026-01-31 10:00(한국) 시작, 기준일 31 → 이용기간 끝 2026-02-28 10:00(한국)
insert into public.subscriptions (id, org_id, plan_id, status, current_period_start, current_period_end, billing_anchor_day) values
  ('a0000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', (select id from plans where code = 'pro'),
   'active', '2026-01-31 01:00+00', '2026-02-28 01:00+00', 31),
  ('b0000000-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-000000000002', (select id from plans where code = 'pro'),
   'active', '2026-01-31 01:00+00', '2026-02-28 01:00+00', 31);
insert into public.billing_methods (org_id, customer_key, billing_key, card_company, card_number) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'ck-a', 'bk-a', '신한', '4330****1111'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'ck-b', 'bk-b', '국민', '4330****2222');

-- ── R. 자동 재결제 ─────────────────────────────────────────────────────
select pg_temp.assert(
  (select count(*) from public.billing_due_subscriptions('2026-02-28 00:59+00', 50)) = 0, 'R0 기한 전에는 대상 없음');
select pg_temp.assert(
  (select array_agg(x order by x) from public.billing_due_subscriptions('2026-02-28 01:00+00', 50) x)
  = array['a0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000b']::uuid[], 'R1 기한 도래 대상');

create temp table r as select public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', '2026-02-28 01:00+00') j;
select pg_temp.assert((select j->>'action' from r) = 'charge', 'R2 첫 선점은 청구');
select pg_temp.assert((select j->>'order_id' from r) = 'pro-aaaaaaaa0000-20260228-r1', 'R2 결정적 주문번호');
select pg_temp.assert((select (j->>'amount')::int from r) = 319000, 'R2 금액 319,000원(부가세 포함)');
select pg_temp.assert((select j->>'billing_key' from r) = 'bk-a', 'R2 자기 조직 빌링키');
select pg_temp.assert((select (j->>'period_end')::timestamptz from r) = '2026-03-31 01:00+00', 'R2 2/28 → 3/31(기준일 31 복귀)');

select pg_temp.assert(
  public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', '2026-02-28 01:01+00')->>'reason' = 'in_progress',
  'R3 임대 중인 시도가 있으면 두 번째 실행은 건너뜀');
select pg_temp.assert(
  (select count(*) from public.billing_payments where subscription_id = 'a0000000-0000-0000-0000-00000000000a') = 1,
  'R3 시도 행은 하나');

create temp table r4 as select public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', '2026-02-28 01:11+00') j;
select pg_temp.assert((select j->>'action' = 'charge' and (j->>'resume')::boolean from r4), 'R4 임대 만료 후에는 같은 시도를 재개');
select pg_temp.assert((select j->>'order_id' from r4) = 'pro-aaaaaaaa0000-20260228-r1', 'R4 같은 주문번호(토스 멱등 키) 재사용');

select pg_temp.assert(
  public.billing_finalize_renewal('pro-aaaaaaaa0000-20260228-r1', true, 'pk-a-r1', '2026-02-28 01:12+00')->>'result' = 'done',
  'R5 결제 확정');
select pg_temp.assert(
  (select status = 'active' and current_period_start = '2026-02-28 01:00+00' and current_period_end = '2026-03-31 01:00+00'
     from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a'), 'R5 이용기간 3/31 까지 연장');
select pg_temp.assert(
  public.billing_finalize_renewal('pro-aaaaaaaa0000-20260228-r1', true, 'pk-a-r1')->>'result' = 'noop', 'R6 중복 확정은 무시');
select pg_temp.assert(
  public.billing_finalize_renewal('pro-aaaaaaaa0000-20260228-r1', false, null, null, 'X')->>'result' = 'noop', 'R6 뒤늦은 실패 결과도 무시');
select pg_temp.assert(
  public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', '2026-02-28 02:00+00')->>'reason' = 'not_due',
  'R7 같은 주기는 다시 청구하지 않음');
select pg_temp.assert(
  pg_temp.fails($$insert into public.billing_payments (org_id, subscription_id, order_id, order_name, amount, status, kind, period_start, period_end)
                 values ('aaaaaaaa-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'dup-x', 'x', 319000, 'PENDING', 'renewal',
                         '2026-02-28 01:00+00', '2026-03-31 01:00+00')$$, '%billing_payments_one_live_renewal%'),
  'R8 같은 주기 두 번째 살아 있는 시도는 DB 가 거부');

-- 다음 달: 3/31 → 4/30
select pg_temp.assert(
  public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', '2026-03-31 01:00+00')->>'order_id' = 'pro-aaaaaaaa0000-20260331-r1',
  'R9 다음 주기 시도');
select public.billing_finalize_renewal('pro-aaaaaaaa0000-20260331-r1', true, 'pk-a-r2');
select pg_temp.assert(
  (select current_period_end from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a') = '2026-04-30 01:00+00',
  'R9 3/31 → 4/30');
select pg_temp.assert(public.billing_period_end('2028-01-30 15:30+00', 31) = '2028-02-28 15:30+00', 'R10 윤년: 한국 1/31 00:30 → 2/29 00:30');
select pg_temp.assert(public.billing_period_end('2026-12-15 03:00+00', 15) = '2027-01-15 03:00+00', 'R10 연말 → 다음 해');

-- ── F. 재결제 실패와 재시도 ────────────────────────────────────────────
select pg_temp.assert(
  public.billing_claim_renewal('b0000000-0000-0000-0000-00000000000b', '2026-02-28 01:00+00')->>'order_id' = 'pro-bbbbbbbb0000-20260228-r1', 'F1 시도 1');
select pg_temp.assert(
  public.billing_finalize_renewal('pro-bbbbbbbb0000-20260228-r1', false, null, null, 'REJECT_CARD_COMPANY', '거절')->>'result' = 'failed', 'F1 실패 확정');
select pg_temp.assert((select status from public.subscriptions where id = 'b0000000-0000-0000-0000-00000000000b') = 'past_due', 'F1 연체');
select pg_temp.assert(
  public.billing_claim_renewal('b0000000-0000-0000-0000-00000000000b', '2026-02-28 12:00+00')->>'reason' = 'retry_later', 'F2 하루 안에는 재시도 안 함');
select pg_temp.assert(
  public.billing_claim_renewal('b0000000-0000-0000-0000-00000000000b', now() /* 실패 시각 기준 */ + interval '1 day')->>'order_id'
  = 'pro-bbbbbbbb0000-20260228-r2', 'F3 하루 뒤 시도 2(새 주문번호)');
select public.billing_finalize_renewal('pro-bbbbbbbb0000-20260228-r2', false, null, null, 'REJECT_CARD_COMPANY');
select pg_temp.assert(
  public.billing_claim_renewal('b0000000-0000-0000-0000-00000000000b', now() + interval '1 day 23 hours')->>'reason' = 'retry_later',
  'F4 두 번째 실패 후 2일 안에는 재시도 안 함');
select pg_temp.assert(
  public.billing_claim_renewal('b0000000-0000-0000-0000-00000000000b', now() + interval '2 days 1 minute')->>'order_id'
  = 'pro-bbbbbbbb0000-20260228-r3', 'F5 시도 3');
select pg_temp.assert(
  (public.billing_finalize_renewal('pro-bbbbbbbb0000-20260228-r3', false, null, null, 'REJECT_CARD_COMPANY')->>'failures')::int = 3, 'F5 세 번째 실패');
select pg_temp.assert((select status from public.subscriptions where id = 'b0000000-0000-0000-0000-00000000000b') = 'canceled', 'F6 3회 실패 후 종료');
select pg_temp.assert(
  public.billing_claim_renewal('b0000000-0000-0000-0000-00000000000b', now() + interval '30 days')->>'reason' = 'status_canceled', 'F6 종료 후 청구 없음');
select pg_temp.assert(
  (select count(*) from public.billing_payments where subscription_id = 'b0000000-0000-0000-0000-00000000000b') = 3, 'F6 시도는 정확히 3번');
select pg_temp.assert(
  (select count(*) from public.subscription_events where subscription_id = 'b0000000-0000-0000-0000-00000000000b' and kind = 'renewal_exhausted') = 1,
  'F6 중단 이력 1건');

-- 카드 없음: 토스를 부르지 않고 실패로 센다
insert into public.subscriptions (id, org_id, plan_id, status, current_period_start, current_period_end, billing_anchor_day) values
  ('c0000000-0000-0000-0000-00000000000c', 'cccccccc-0000-0000-0000-000000000003', (select id from plans where code = 'pro'),
   'active', '2026-01-10 01:00+00', '2026-02-10 01:00+00', 10);
select pg_temp.assert(
  public.billing_claim_renewal('c0000000-0000-0000-0000-00000000000c', '2026-02-10 01:00+00')->>'reason' = 'no_billing_method', 'F7 카드 없음');
select pg_temp.assert((select status from public.subscriptions where id = 'c0000000-0000-0000-0000-00000000000c') = 'past_due', 'F7 연체');

-- ── C. 해지 예약 ──────────────────────────────────────────────────────
-- A 구독을 "지금 이용 중"으로 옮긴다(해지 함수는 실제 현재 시각을 쓴다).
update public.subscriptions
   set current_period_start = now() - interval '5 days', current_period_end = now() + interval '20 days'
 where id = 'a0000000-0000-0000-0000-00000000000a';

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.assert(pg_temp.fails($$select public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', true)$$, '%조직 관리자만%'),
  'C1 응시자는 해지 불가');
reset role;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.assert(pg_temp.fails($$select public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', true)$$, '%조직 관리자만%'),
  'C1 다른 조직 소유자는 해지 불가');
select pg_temp.assert(pg_temp.fails($$update public.subscriptions set cancel_at_period_end = true where org_id = 'aaaaaaaa-0000-0000-0000-000000000001'$$)
  or pg_temp.visible_count($$select count(*) from public.subscriptions where org_id = 'aaaaaaaa-0000-0000-0000-000000000001'$$) = 0, 'C1 다른 조직 구독은 보이지도 않음');
reset role;

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.assert(
  (public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', true)->>'cancel_at_period_end')::boolean,
  'C2 조직 관리자 해지 예약');
select pg_temp.assert(
  not (public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', false)->>'cancel_at_period_end')::boolean,
  'C3 해지 예약 취소');
select pg_temp.assert(pg_temp.fails($$select public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', false)$$, '%되돌릴 해지 예약이 없습니다%'),
  'C3 예약이 없으면 취소할 것도 없음');
select public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', true);
select pg_temp.assert(
  (select array_agg(kind order by created_at, kind) from public.subscription_events
    where org_id = 'aaaaaaaa-0000-0000-0000-000000000001' and kind like 'cancel%')
  @> array['cancel_scheduled', 'cancel_revoked']::text[], 'C4 이력(예약·취소)이 관리자에게 보임');
reset role;

select pg_temp.assert(
  (select status = 'active' and cancel_at_period_end and current_period_end > now()
     from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a'), 'C5 결제한 기간 동안은 계속 이용');
select pg_temp.assert(
  public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', now() + interval '20 days')->>'reason' = 'canceled_at_period_end',
  'C6 기간이 끝나면 결제 없이 종료');
select pg_temp.assert(
  (select status from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a') = 'canceled', 'C6 종료 상태');
select pg_temp.assert(
  (select count(*) from public.billing_payments where subscription_id = 'a0000000-0000-0000-0000-00000000000a'
     and period_start > now()) = 0, 'C6 이후 청구 행 없음');

-- 진행 중인 재결제가 있으면 해지 거절, 그리고 재결제는 해지 예약보다 먼저 끝낸다
update public.subscriptions set status = 'active', cancel_at_period_end = false, ended_at = null,
       current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 minute'
 where id = 'a0000000-0000-0000-0000-00000000000a';
select pg_temp.assert(public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', now())->>'action' = 'charge', 'C7 재결제 선점');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.assert(pg_temp.fails($$select public.billing_set_cancel_at_period_end('aaaaaaaa-0000-0000-0000-000000000001', true)$$, '%결제가 처리 중%'),
  'C7 결제 진행 중에는 해지 거절');
reset role;
update public.subscriptions set cancel_at_period_end = true where id = 'a0000000-0000-0000-0000-00000000000a';  -- 만약 끼어들었더라도
select pg_temp.assert(
  (public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', now() + interval '11 minutes')->>'resume')::boolean,
  'C8 이미 보낸 시도는 해지보다 먼저 재개해 결과를 확정(돈만 나가고 이용권 없는 상태 방지)');

-- 연체 중 해지 → 즉시 종료, 더 이상 시도 없음
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.assert(
  public.billing_set_cancel_at_period_end('cccccccc-0000-0000-0000-000000000003', true)->>'status' = 'canceled', 'C9 연체 구독 해지는 즉시');
reset role;
select pg_temp.assert(
  public.billing_claim_renewal('c0000000-0000-0000-0000-00000000000c', now())->>'reason' = 'status_canceled', 'C9 이후 시도 없음');

-- ── U. Pro 포함 10명 집계 ─────────────────────────────────────────────
-- D: Pro 구독, 지금 이용 중. 과금 대상(seat_enforced)이고 응시권 잔액 0 — Pro 동안에는 막히지 않아야 한다.
update public.organizations set seat_enforced = true where id = 'dddddddd-0000-0000-0000-000000000004';
insert into public.subscriptions (id, org_id, plan_id, status, current_period_start, current_period_end, billing_anchor_day) values
  ('d0000000-0000-0000-0000-00000000000d', 'dddddddd-0000-0000-0000-000000000004', (select id from plans where code = 'pro'),
   'active', now() - interval '3 days', now() + interval '27 days', 1);
insert into public.exams (id, org_id, title, is_test_mode) values
  ('d1000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000004', '본시험', false),
  ('d2000000-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-000000000004', '연습', true);
insert into public.exam_sessions (id, exam_id)
  select ('d1000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'd1000000-0000-0000-0000-000000000001'
    from generate_series(1, 12) g;
select public.consume_seat_for_session(id) from public.exam_sessions where exam_id = 'd1000000-0000-0000-0000-000000000001';
select pg_temp.assert(
  (select count(*) = 12 and count(*) filter (where included) = 10 and max(seq) = 12
     from public.subscription_seat_usage where subscription_id = 'd0000000-0000-0000-0000-00000000000d'), 'U1 12명: 포함 10 · 초과 2');
select public.consume_seat_for_session('d1000000-0000-0000-0000-000000000001');
select pg_temp.assert(
  (select count(*) from public.subscription_seat_usage where subscription_id = 'd0000000-0000-0000-0000-00000000000d') = 12,
  'U2 같은 세션은 한 번만 집계');
select pg_temp.assert(
  (select count(*) from public.seat_ledger where org_id = 'dddddddd-0000-0000-0000-000000000004') = 0,
  'U3 Pro 기간 응시는 응시권 장부를 건드리지 않음(소급 차감·추가 청구 없음)');
insert into public.exam_sessions (id, exam_id) values ('d2000000-0000-0000-0000-000000000099', 'd2000000-0000-0000-0000-000000000002');
select public.consume_seat_for_session('d2000000-0000-0000-0000-000000000099');
select pg_temp.assert(
  not exists (select 1 from public.subscription_seat_usage where session_id = 'd2000000-0000-0000-0000-000000000099'), 'U4 테스트 모드는 집계 안 함');

-- 주기 경계: 갱신되면 순번이 1부터 다시
update public.subscriptions set current_period_start = now() - interval '1 second', current_period_end = now() + interval '30 days'
 where id = 'd0000000-0000-0000-0000-00000000000d';
insert into public.exam_sessions (id, exam_id) values ('d1000000-0000-0000-0000-000000000100', 'd1000000-0000-0000-0000-000000000001');
select public.consume_seat_for_session('d1000000-0000-0000-0000-000000000100');
select pg_temp.assert(
  (select seq = 1 and included from public.subscription_seat_usage where session_id = 'd1000000-0000-0000-0000-000000000100'),
  'U5 새 주기는 1번부터, 포함');

-- 화면 집계 RPC 와 권한
update public.subscriptions set current_period_start = now() - interval '3 days', current_period_end = now() + interval '27 days'
 where id = 'd0000000-0000-0000-0000-00000000000d';
insert into public.org_members (org_id, user_id, role) values
  ('dddddddd-0000-0000-0000-000000000004', '22222222-2222-2222-2222-222222222222', 'org_admin');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.assert(
  (select (u->>'used')::int = 12 and (u->>'overage')::int = 2 and (u->>'included')::int = 10
     from (select public.org_subscription_usage('dddddddd-0000-0000-0000-000000000004') u) x), 'U6 관리자 화면 집계');
reset role;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.assert(pg_temp.fails($$select public.org_subscription_usage('dddddddd-0000-0000-0000-000000000004')$$, '%권한이 없습니다%'),
  'U7 다른 조직은 집계 조회 불가');
select pg_temp.assert((select count(*) from public.subscription_seat_usage) = 0, 'U7 다른 조직 집계 행은 보이지 않음');
reset role;

-- 주기 시작이 비어 있는 옛 활성 구독: 응시를 막지 않고 집계만 건너뜀
update public.subscriptions set current_period_start = null where id = 'd0000000-0000-0000-0000-00000000000d';
insert into public.exam_sessions (id, exam_id) values ('d1000000-0000-0000-0000-000000000150', 'd1000000-0000-0000-0000-000000000001');
select public.consume_seat_for_session('d1000000-0000-0000-0000-000000000150');
select pg_temp.assert(
  not exists (select 1 from public.subscription_seat_usage where session_id = 'd1000000-0000-0000-0000-000000000150')
  and not exists (select 1 from public.seat_ledger where session_id = 'd1000000-0000-0000-0000-000000000150'),
  'U7b 주기 시작 없는 옛 구독: 응시 허용, 집계·차감 없음');

-- 구독 없는 과금 조직은 예전처럼 응시권 차감(회귀)
update public.subscriptions set status = 'canceled' where id = 'd0000000-0000-0000-0000-00000000000d';
insert into public.seat_ledger (org_id, delta, reason, note) values ('dddddddd-0000-0000-0000-000000000004', 1, 'grant', 'test');
insert into public.exam_sessions (id, exam_id) values
  ('d1000000-0000-0000-0000-000000000201', 'd1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000202', 'd1000000-0000-0000-0000-000000000001');
select public.consume_seat_for_session('d1000000-0000-0000-0000-000000000201');
select pg_temp.assert(pg_temp.fails($$select public.consume_seat_for_session('d1000000-0000-0000-0000-000000000202')$$, '%소진%'),
  'U8 구독 없으면 응시권 잔액대로(0이면 막힘)');

-- ── S. 응시권 취소·환불 반영 ───────────────────────────────────────────
-- E: 응시권 4명분 구매(110,000원), 3명분 사용 → 잔액 1
update public.organizations set seat_enforced = true where id = 'eeeeeeee-0000-0000-0000-000000000005';
insert into public.seat_orders (org_id, order_id, seats, amount, status, payment_key) values
  ('eeeeeeee-0000-0000-0000-000000000005', 'seat-e1', 4, 110000, 'DONE', 'pk-e1'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'seat-e2', 2, 55000, 'DONE', 'pk-e2'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'seat-e3', 1, 27500, 'READY', null);
insert into public.seat_ledger (org_id, delta, reason, order_id) values
  ('eeeeeeee-0000-0000-0000-000000000005', 4, 'purchase', 'seat-e1'),
  ('eeeeeeee-0000-0000-0000-000000000005', -3, 'consume', null);
select pg_temp.assert(
  pg_temp.fails($$insert into public.seat_ledger (org_id, delta, reason, order_id) values ('eeeeeeee-0000-0000-0000-000000000005', 4, 'purchase', 'seat-e1')$$),
  'S0 같은 주문 구매 적립은 한 번만');

create temp table s1 as select public.seat_apply_payment_status('seat-e1', 'pk-e1', 'PARTIAL_CANCELED', 110000, 55000) j;
select pg_temp.assert((select j->>'status' = 'PARTIAL_CANCELED' and (j->>'seats_removed')::int = 2 from s1), 'S1 부분 취소 55,000원 = 2명분 회수');
select pg_temp.assert((select (j->>'used_seats_shortfall')::int from s1) = 1, 'S1 이미 사용된 1명분이 포함됨을 표시');
select pg_temp.assert(
  (select sum(delta) from public.seat_ledger where org_id = 'eeeeeeee-0000-0000-0000-000000000005') = -1, 'S1 잔액 -1(사용분 포함 환불 — 확인 필요)');
select pg_temp.assert(
  public.seat_apply_payment_status('seat-e1', 'pk-e1', 'PARTIAL_CANCELED', 110000, 55000)->>'result' = 'unchanged', 'S2 같은 이벤트 중복은 무변경');
select pg_temp.assert(
  public.seat_apply_payment_status('seat-e1', 'pk-e1', 'PARTIAL_CANCELED', 110000, 82500)->>'result' = 'unchanged', 'S3 늦게 온 옛 상태(순서 역전)는 되돌리지 않음');
select pg_temp.assert(
  (select count(*) from public.seat_ledger where order_id = 'seat-e1' and reason = 'refund') = 1, 'S3 회수 행은 1건');
create temp table s4 as select public.seat_apply_payment_status('seat-e1', 'pk-e1', 'CANCELED', 110000, 0) j;
select pg_temp.assert((select j->>'status' = 'CANCELED' and (j->>'seats_removed')::int = 2 from s4), 'S4 전액 취소 — 나머지 2명분 회수');
select pg_temp.assert(
  (select refunded_seats = 4 and canceled_amount = 110000 from public.seat_orders where order_id = 'seat-e1'), 'S4 주문 기록');
select pg_temp.assert(
  public.seat_apply_payment_status('seat-e1', 'pk-e1', 'PARTIAL_CANCELED', 110000, 55000)->>'result' = 'unchanged', 'S5 전액 취소 뒤 부분 취소 이벤트는 무시');
create temp table s6 as select public.seat_apply_payment_status('seat-e2', 'pk-e2', 'PARTIAL_CANCELED', 55000, 25000) j;
select pg_temp.assert((select (j->>'seats_removed')::int = 1 and (j->>'unmatched_amount')::int = 2500 from s6),
  'S6 1명분 단가로 나눠떨어지지 않는 부분 취소: 다 채운 1명분만 회수, 남는 2,500원은 표시');
select pg_temp.assert(public.seat_apply_payment_status('seat-e2', 'pk-x', 'CANCELED', 55000, 0)->>'result' = 'mismatch', 'S7 결제키 불일치');
select pg_temp.assert(public.seat_apply_payment_status('seat-e2', 'pk-e2', 'CANCELED', 99999, 0)->>'result' = 'mismatch', 'S7 금액 불일치');
select pg_temp.assert(public.seat_apply_payment_status('seat-e3', 'pk-e3', 'DONE', 27500, 27500)->>'result' = 'ignored', 'S8 승인 전 주문은 확정하지 않음');
select pg_temp.assert(public.seat_apply_payment_status('nope', 'pk', 'CANCELED', 1, 0)->>'result' = 'not_found', 'S8 모르는 주문');

-- ── B. Pro 결제 취소·환불 반영 ─────────────────────────────────────────
-- A 구독: C8 에서 재개된 PENDING 시도가 있다. 토스 조회가 DONE 이면 확정한다.
select pg_temp.assert(
  public.billing_apply_payment_status(
    (select order_id from public.billing_payments where subscription_id = 'a0000000-0000-0000-0000-00000000000a' and status = 'PENDING'),
    'pk-a-pend', 'DONE', 319000, 319000)->>'result' = 'finalized', 'B1 PENDING 시도가 토스에서 완료면 확정');
select pg_temp.assert(
  (select current_period_end > now() from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a'), 'B1 이용기간 연장');
create temp table b2 as
  select order_id from public.billing_payments where subscription_id = 'a0000000-0000-0000-0000-00000000000a' and payment_key = 'pk-a-pend';
select pg_temp.assert(
  public.billing_apply_payment_status((select order_id from b2), 'pk-a-pend', 'PARTIAL_CANCELED', 319000, 219000)->>'status' = 'PARTIAL_CANCELED',
  'B2 부분 환불 기록');
select pg_temp.assert(
  (select status from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a') <> 'canceled', 'B2 부분 환불은 이용기간을 바꾸지 않음');
select pg_temp.assert(
  public.billing_apply_payment_status((select order_id from b2), 'pk-a-pend', 'CANCELED', 319000, 0)->>'status' = 'CANCELED', 'B3 전액 환불');
select pg_temp.assert(
  (select status = 'canceled' and ended_at is not null from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a'),
  'B3 이용 중 주기 전액 환불 → 이용 종료, 이후 청구 없음');
select pg_temp.assert(
  public.billing_apply_payment_status((select order_id from b2), 'pk-a-pend', 'PARTIAL_CANCELED', 319000, 219000)->>'result' = 'unchanged',
  'B4 순서 역전(옛 부분 환불)은 무시');
select pg_temp.assert(
  (select canceled_amount from public.billing_payments where order_id = (select order_id from b2)) = 319000, 'B4 취소 금액 유지');
select pg_temp.assert(
  public.billing_apply_payment_status('pro-bbbbbbbb0000-20260228-r1', 'pk', 'DONE', 319000, 319000)->>'result' = 'anomaly',
  'B5 우리 기록은 실패인데 토스는 완료 → 자동 수정하지 않고 이상으로 보고');
select pg_temp.assert(
  public.billing_apply_payment_status('pro-aaaaaaaa0000-20260228-r1', 'pk-wrong', 'CANCELED', 319000, 0)->>'result' = 'mismatch', 'B6 결제키 불일치');

-- ── P. 권한 ───────────────────────────────────────────────────────────
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.assert(pg_temp.fails($$select public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a')$$, '%permission denied%'),
  'P1 조직 소유자도 청구 선점 함수는 실행 불가(service_role 전용)');
select pg_temp.assert(pg_temp.fails($$select public.billing_finalize_renewal('x', true)$$, '%permission denied%'), 'P1 확정 함수 실행 불가');
select pg_temp.assert(pg_temp.fails($$select public.seat_apply_payment_status('seat-e1', 'pk', 'CANCELED', 1, 0)$$, '%permission denied%'), 'P1 환불 반영 실행 불가');
select pg_temp.assert(pg_temp.fails($$select * from public.billing_due_subscriptions()$$, '%permission denied%'), 'P1 대상 목록 실행 불가');
select pg_temp.assert(pg_temp.fails($$insert into public.subscription_events (org_id, kind) values ('aaaaaaaa-0000-0000-0000-000000000001', 'renewed')$$, '%permission denied%'),
  'P2 구독 이력 직접 쓰기 불가');
select pg_temp.assert(pg_temp.fails($$update public.billing_payments set status = 'DONE'$$, '%permission denied%'), 'P2 결제 이력 직접 수정 불가');
select pg_temp.assert((select count(*) from public.billing_methods) = 0, 'P3 빌링키 테이블은 읽을 수 없음');
reset role;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.assert(
  (select count(*) from public.billing_payments where org_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
  and (select count(*) from public.subscription_events where org_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
  and (select count(*) from public.billing_payments where org_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 3,
  'P4 B 조직 소유자는 자기 결제 이력만');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.assert((select count(*) from public.subscription_events) > 0, 'P5 플랫폼 운영자는 전체 이력 조회');
reset role;

select '✅ 결제 생애주기 테스트 통과' as result;
rollback;
