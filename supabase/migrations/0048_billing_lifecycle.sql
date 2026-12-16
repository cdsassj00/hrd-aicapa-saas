-- 0048_billing_lifecycle.sql
--
-- 결제 생애주기 다섯 가지를 DB 쪽에서 닫는다.
--   1) Pro 월 구독 자동 재결제 — 같은 주기를 두 번 청구하지 않는 "청구 선점(claim)" 장치
--   2) 해지 예약 — 결제한 기간은 보장, 다음 청구는 차단
--   3) Pro 포함 인원(10명) 집계 — 조직·구독 주기별, 초과는 기록만(자동 청구·차감 없음)
--   4) (서버 코드) 응시권 결제 키 대체 제거 — DB 변경 없음
--   5) 토스 취소·환불 결과 반영 — 결제 이력·구독·응시권 장부
--
-- 원칙
--   · 돈이 움직이는 판단(이 주기를 청구해도 되나, 이 환불로 몇 명분을 빼나)은 전부 행 잠금 아래
--     SQL 함수 한 곳에서 한다. Edge Function 은 토스 호출과 결과 전달만 한다.
--   · 청구 시도는 결정적 주문번호(구독·주기·시도 차수)로 만든다. 토스 Idempotency-Key 가
--     주문번호라서, 같은 시도를 다시 보내도 토스가 첫 응답을 돌려줄 뿐 두 번 결제되지 않는다.
--   · 응답이 애매하면(네트워크 오류·5xx·409 처리 중) 실패로 적지 않고 PENDING 으로 남긴다.
--     다음 실행이 같은 주문번호로 다시 보내 결과를 확정한다.
--   · 쓰기 함수는 service_role 전용(조직 관리자 해지 예약 함수만 예외 — 내부에서 권한 확인).

-- ─────────────────────────────────────────────────────────────────────────
-- 스키마
-- ─────────────────────────────────────────────────────────────────────────

-- 요금제별 월 포함 응시 인원. Pro = 10명(랜딩·환불정책 "응시 10명 포함"). null = 집계만, 한도 없음.
alter table public.plans add column if not exists included_applicants integer
  check (included_applicants is null or included_applicants >= 0);
update public.plans set included_applicants = 10 where code = 'pro' and included_applicants is null;

alter table public.subscriptions
  add column if not exists billing_anchor_day  smallint check (billing_anchor_day between 1 and 31),
  add column if not exists cancel_requested_at timestamptz,
  add column if not exists cancel_requested_by uuid references auth.users(id) on delete set null,
  add column if not exists ended_at            timestamptz;
-- 기존 행 검사는 건너뛰고(not valid) 새 값부터 강제한다 — 운영에 예상 밖 값이 있어도 적용이 멈추지 않게.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_status_check') then
    alter table public.subscriptions add constraint subscriptions_status_check
      check (status in ('trialing', 'active', 'past_due', 'canceled')) not valid;
  end if;
end $$;

alter table public.billing_payments
  add column if not exists kind            text not null default 'initial',
  add column if not exists attempt         integer not null default 1,
  add column if not exists lease_until     timestamptz,
  add column if not exists canceled_amount integer not null default 0,
  add column if not exists last_synced_at  timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'billing_payments_kind_check') then
    alter table public.billing_payments add constraint billing_payments_kind_check
      check (kind in ('initial', 'renewal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'billing_payments_status_check') then
    alter table public.billing_payments add constraint billing_payments_status_check
      check (status in ('PENDING', 'DONE', 'FAILED', 'CANCELED', 'PARTIAL_CANCELED')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'billing_payments_canceled_check') then
    alter table public.billing_payments add constraint billing_payments_canceled_check
      check (canceled_amount between 0 and amount);
  end if;
end $$;
-- 한 구독의 한 주기에는 살아 있는(실패가 아닌) 재결제가 하나뿐 — 이중 청구의 마지막 방어선.
create unique index if not exists billing_payments_one_live_renewal
  on public.billing_payments (subscription_id, period_start)
  where kind = 'renewal' and status <> 'FAILED';

alter table public.seat_orders
  add column if not exists canceled_amount integer not null default 0,
  add column if not exists refunded_seats  integer not null default 0,
  add column if not exists last_synced_at  timestamptz;
alter table public.seat_orders drop constraint if exists seat_orders_status_check;
alter table public.seat_orders add constraint seat_orders_status_check
  check (status in ('READY', 'DONE', 'FAILED', 'CANCELED', 'PARTIAL_CANCELED'));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'seat_orders_refund_check') then
    alter table public.seat_orders add constraint seat_orders_refund_check
      check (refunded_seats between 0 and seats and canceled_amount between 0 and amount);
  end if;
end $$;
-- 주문 하나에 구매 적립은 한 번뿐.
create unique index if not exists seat_ledger_one_purchase_per_order
  on public.seat_ledger (order_id) where reason = 'purchase';

-- ── subscription_events : 구독 이력(추가 전용) ──
-- 화면의 "해지 예약됨"·"재결제 실패"가 무엇에 근거하는지 남긴다.
create table if not exists public.subscription_events (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  kind            text not null check (kind in (
                    'cancel_scheduled', 'cancel_revoked', 'canceled', 'ended',
                    'renewed', 'renewal_failed', 'renewal_exhausted',
                    'refunded', 'partially_refunded')),
  order_id        text,
  actor           uuid references auth.users(id) on delete set null,
  detail          jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
alter table public.subscription_events enable row level security;
create index if not exists subscription_events_org_idx on public.subscription_events (org_id, created_at desc);
drop policy if exists "subscription events read" on public.subscription_events;
create policy "subscription events read" on public.subscription_events
  for select to authenticated
  using (public.is_org_admin(org_id) or public.is_platform_admin());

-- ── subscription_seat_usage : Pro 주기별 응시 집계 ──
-- 응시 세션 1건 = 1행. 주기 안 순번(seq)이 포함 인원 이하면 포함, 넘으면 초과로 표시만 한다.
-- 초과분 청구 방식은 아직 정해지지 않았다 → 여기서는 기록만 하고 장부·결제는 건드리지 않는다.
create table if not exists public.subscription_seat_usage (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  period_start    timestamptz not null,
  period_end      timestamptz not null,
  session_id      uuid not null references public.exam_sessions(id) on delete cascade,
  seq             integer not null check (seq >= 1),
  included        boolean not null,
  created_at      timestamptz not null default now(),
  unique (session_id),
  unique (subscription_id, period_start, seq)
);
alter table public.subscription_seat_usage enable row level security;
create index if not exists subscription_seat_usage_org_idx
  on public.subscription_seat_usage (org_id, period_start desc);
drop policy if exists "subscription usage read" on public.subscription_seat_usage;
create policy "subscription usage read" on public.subscription_seat_usage
  for select to authenticated
  using (public.is_org_admin(org_id) or public.is_platform_admin());

revoke insert, update, delete, truncate on public.subscription_events, public.subscription_seat_usage
  from anon, authenticated;
revoke select on public.subscription_events, public.subscription_seat_usage from anon;
-- 결제 이력도 같은 방식으로 쓰기 권한을 회수한다(정책이 없어도 기본 권한으로 조용히 통과하는 것 방지).
revoke insert, update, delete, truncate on public.billing_payments, public.billing_methods
  from anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────
-- 주기 계산
-- ─────────────────────────────────────────────────────────────────────────

-- 다음 주기 끝. 한국 시간 기준 "결제일(기준일)"을 매달 유지하고, 그 달에 그날이 없으면 말일.
-- 1/31 시작 → 2/28(29) → 3/31 → 4/30 … 기준일이 29~31이어도 짧은 달 뒤에 앞당겨지지 않는다.
-- _shared/billingRenewal.ts nextPeriodEnd 와 같은 규칙(테스트로 대조).
create or replace function public.billing_period_end(_start timestamptz, _anchor_day integer)
returns timestamptz
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  _local  timestamp := _start at time zone 'Asia/Seoul';
  _month  timestamp := date_trunc('month', _local) + interval '1 month';
  _last   integer   := extract(day from (_month + interval '1 month' - interval '1 day'))::int;
  _day    integer   := least(greatest(coalesce(_anchor_day, extract(day from _local)::int), 1), _last);
begin
  return (_month + make_interval(days => _day - 1) + (_local - date_trunc('day', _local)))
         at time zone 'Asia/Seoul';
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 1) 자동 재결제 — 선점 / 확정
-- ─────────────────────────────────────────────────────────────────────────

-- 재결제 시도 한계와 간격: 기한 당일, +1일, +3일. 세 번 모두 실패하면 구독을 끝낸다(추가 청구 없음).
create or replace function public.billing_retry_delay(_failures integer)
returns interval
language sql
immutable
set search_path = public, pg_temp
as $$
  select case _failures when 1 then interval '1 day' when 2 then interval '2 days' else interval '0' end
$$;

-- 지금 재결제 대상인 구독 id. 대상: 활성/연체 + 이용기간 끝남 + 유료 요금제.
create or replace function public.billing_due_subscriptions(_now timestamptz default now(), _limit integer default 50)
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.id
    from public.subscriptions s
    join public.plans p on p.id = s.plan_id
   where s.status in ('active', 'past_due')
     and s.current_period_end is not null
     and s.current_period_end <= _now
     and p.price_monthly > 0
   order by s.current_period_end
   limit greatest(_limit, 0)
$$;

-- 청구 선점. 구독 행을 잠그고 "지금 이 주기를 청구해도 되는가"를 결정한다.
-- 반환: {action:'charge', order_id, amount, billing_key, customer_key, ...} 또는 {action:'skip', reason}.
-- billing_key 를 돌려주므로 service_role 전용.
create or replace function public.billing_claim_renewal(
  _subscription_id uuid, _now timestamptz default now(), _lease_seconds integer default 600)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _sub      public.subscriptions;
  _plan     public.plans;
  _pay      public.billing_payments;
  _method   public.billing_methods;
  _start    timestamptz;
  _end      timestamptz;
  _anchor   integer;
  _failures integer;
  _last_fail timestamptz;
  _amount   integer;
  _order_id text;
begin
  select * into _sub from public.subscriptions where id = _subscription_id for update;
  if _sub.id is null then
    return jsonb_build_object('action', 'skip', 'reason', 'not_found');
  end if;
  if _sub.status not in ('active', 'past_due') then
    return jsonb_build_object('action', 'skip', 'reason', 'status_' || _sub.status);
  end if;
  if _sub.current_period_end is null or _sub.current_period_end > _now then
    return jsonb_build_object('action', 'skip', 'reason', 'not_due');
  end if;

  _start  := _sub.current_period_end;
  _anchor := coalesce(_sub.billing_anchor_day, extract(day from (_start at time zone 'Asia/Seoul'))::int);
  _end    := public.billing_period_end(_start, _anchor);

  -- (a) 이 주기에 이미 진행 중인 시도가 있으면 그것부터 끝낸다 — 해지 예약보다 먼저.
  --     토스에서 이미 결제됐을 수 있는 시도를 버리면 "돈은 나갔는데 이용권은 없는" 상태가 된다.
  select * into _pay from public.billing_payments
   where subscription_id = _sub.id and period_start = _start and kind = 'renewal' and status <> 'FAILED'
   limit 1;
  if _pay.id is not null then
    if _pay.status = 'PENDING' then
      if _pay.lease_until is not null and _pay.lease_until > _now then
        return jsonb_build_object('action', 'skip', 'reason', 'in_progress', 'order_id', _pay.order_id);
      end if;
      select * into _method from public.billing_methods where org_id = _sub.org_id;
      if _method.org_id is null then
        -- 카드가 사라졌어도 같은 주문번호 재전송은 빌링키가 있어야 한다. 사람이 확인해야 하는 상태.
        return jsonb_build_object('action', 'skip', 'reason', 'pending_without_method', 'order_id', _pay.order_id);
      end if;
      update public.billing_payments set lease_until = _now + make_interval(secs => _lease_seconds)
       where id = _pay.id;
      return jsonb_build_object(
        'action', 'charge', 'resume', true, 'order_id', _pay.order_id, 'order_name', _pay.order_name,
        'amount', _pay.amount, 'org_id', _sub.org_id, 'subscription_id', _sub.id,
        'billing_key', _method.billing_key, 'customer_key', _method.customer_key,
        'period_start', _pay.period_start, 'period_end', _pay.period_end, 'attempt', _pay.attempt);
    end if;
    -- 이미 결제(또는 결제 후 환불)된 주기. 구독 기간 갱신이 빠졌으면 여기서 맞춘다.
    if _pay.status in ('DONE', 'PARTIAL_CANCELED') and _sub.current_period_end = _pay.period_start then
      update public.subscriptions
         set current_period_start = _pay.period_start, current_period_end = _pay.period_end, status = 'active'
       where id = _sub.id;
    end if;
    return jsonb_build_object('action', 'skip', 'reason', 'already_' || lower(_pay.status), 'order_id', _pay.order_id);
  end if;

  -- (b) 해지 예약 → 결제 없이 종료. 결제한 기간(current_period_end 까지)은 이미 보장됐다.
  if _sub.cancel_at_period_end then
    update public.subscriptions set status = 'canceled', ended_at = _start where id = _sub.id;
    insert into public.subscription_events (org_id, subscription_id, kind, detail)
    values (_sub.org_id, _sub.id, 'ended', jsonb_build_object('reason', 'cancel_at_period_end', 'ended_at', _start));
    return jsonb_build_object('action', 'skip', 'reason', 'canceled_at_period_end');
  end if;

  -- (c) 재시도 한계·간격
  select count(*), max(created_at) into _failures, _last_fail
    from public.billing_payments
   where subscription_id = _sub.id and period_start = _start and kind = 'renewal' and status = 'FAILED';
  if _failures >= 3 then
    update public.subscriptions set status = 'canceled', ended_at = _start where id = _sub.id;
    insert into public.subscription_events (org_id, subscription_id, kind, detail)
    values (_sub.org_id, _sub.id, 'renewal_exhausted', jsonb_build_object('failures', _failures));
    return jsonb_build_object('action', 'skip', 'reason', 'retries_exhausted');
  end if;
  if _failures > 0 and _last_fail + public.billing_retry_delay(_failures) > _now then
    return jsonb_build_object('action', 'skip', 'reason', 'retry_later',
                              'next_try_at', _last_fail + public.billing_retry_delay(_failures));
  end if;

  select * into _plan from public.plans where id = _sub.plan_id;
  _amount := round(_plan.price_monthly * 1.1)::int;
  _order_id := 'pro-' || left(replace(_sub.org_id::text, '-', ''), 12) || '-'
               || to_char(_start at time zone 'Asia/Seoul', 'YYYYMMDD') || '-r' || (_failures + 1);

  select * into _method from public.billing_methods where org_id = _sub.org_id;
  if _method.org_id is null then
    -- 카드 없음: 토스를 부르지 않고 실패 1회로 센다.
    insert into public.billing_payments
      (org_id, subscription_id, order_id, order_name, amount, status, kind, attempt,
       period_start, period_end, failure_code, failure_message)
    values (_sub.org_id, _sub.id, _order_id, 'AI 역량평가 Pro 월 구독 (1개월)', _amount, 'FAILED', 'renewal',
            _failures + 1, _start, _end, 'NO_BILLING_METHOD', '등록된 카드가 없습니다.');
    update public.subscriptions set status = 'past_due' where id = _sub.id;
    insert into public.subscription_events (org_id, subscription_id, kind, order_id, detail)
    values (_sub.org_id, _sub.id, 'renewal_failed', _order_id, jsonb_build_object('code', 'NO_BILLING_METHOD'));
    return jsonb_build_object('action', 'skip', 'reason', 'no_billing_method', 'order_id', _order_id);
  end if;

  insert into public.billing_payments
    (org_id, subscription_id, order_id, order_name, amount, status, kind, attempt,
     period_start, period_end, lease_until, card_company, card_number)
  values (_sub.org_id, _sub.id, _order_id, 'AI 역량평가 Pro 월 구독 (1개월)', _amount, 'PENDING', 'renewal',
          _failures + 1, _start, _end, _now + make_interval(secs => _lease_seconds),
          _method.card_company, _method.card_number);

  return jsonb_build_object(
    'action', 'charge', 'resume', false, 'order_id', _order_id, 'order_name', 'AI 역량평가 Pro 월 구독 (1개월)',
    'amount', _amount, 'org_id', _sub.org_id, 'subscription_id', _sub.id,
    'billing_key', _method.billing_key, 'customer_key', _method.customer_key,
    'period_start', _start, 'period_end', _end, 'attempt', _failures + 1);
end $$;

-- 청구 결과 확정. PENDING 인 시도만 바꾼다 → 같은 결과가 두 번 와도 한 번만 반영.
create or replace function public.billing_finalize_renewal(
  _order_id text, _ok boolean, _payment_key text default null, _approved_at timestamptz default null,
  _failure_code text default null, _failure_message text default null, _now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _pay public.billing_payments;
  _sub public.subscriptions;
  _failures integer;
begin
  select * into _pay from public.billing_payments where order_id = _order_id for update;
  if _pay.id is null then
    return jsonb_build_object('result', 'not_found');
  end if;
  if _pay.kind <> 'renewal' or _pay.status <> 'PENDING' then
    return jsonb_build_object('result', 'noop', 'status', _pay.status);
  end if;
  select * into _sub from public.subscriptions where id = _pay.subscription_id for update;

  if _ok then
    update public.billing_payments
       set status = 'DONE', payment_key = _payment_key, approved_at = coalesce(_approved_at, _now), lease_until = null
     where id = _pay.id;
    if _sub.id is not null and _sub.current_period_end = _pay.period_start then
      update public.subscriptions
         set status = 'active', current_period_start = _pay.period_start, current_period_end = _pay.period_end,
             ended_at = null
       where id = _sub.id;
    end if;
    insert into public.subscription_events (org_id, subscription_id, kind, order_id, detail)
    values (_pay.org_id, _pay.subscription_id, 'renewed', _pay.order_id,
            jsonb_build_object('amount', _pay.amount, 'period_end', _pay.period_end));
    return jsonb_build_object('result', 'done');
  end if;

  update public.billing_payments
     set status = 'FAILED', failure_code = coalesce(_failure_code, 'UNKNOWN'),
         failure_message = _failure_message, lease_until = null
   where id = _pay.id;
  insert into public.subscription_events (org_id, subscription_id, kind, order_id, detail)
  values (_pay.org_id, _pay.subscription_id, 'renewal_failed', _pay.order_id,
          jsonb_build_object('code', _failure_code, 'attempt', _pay.attempt));

  select count(*) into _failures from public.billing_payments
   where subscription_id = _pay.subscription_id and period_start = _pay.period_start
     and kind = 'renewal' and status = 'FAILED';
  if _sub.id is not null and _sub.status in ('active', 'past_due') then
    if _failures >= 3 then
      update public.subscriptions set status = 'canceled', ended_at = _pay.period_start where id = _sub.id;
      insert into public.subscription_events (org_id, subscription_id, kind, detail)
      values (_pay.org_id, _pay.subscription_id, 'renewal_exhausted', jsonb_build_object('failures', _failures));
    else
      update public.subscriptions set status = 'past_due' where id = _sub.id;
    end if;
  end if;
  return jsonb_build_object('result', 'failed', 'failures', _failures);
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 2) 해지 예약 / 취소 — 조직 관리자
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.billing_set_cancel_at_period_end(_org_id uuid, _cancel boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _sub public.subscriptions;
begin
  if not public.is_org_admin(_org_id) then
    raise exception '조직 관리자만 구독을 해지할 수 있습니다' using errcode = 'insufficient_privilege';
  end if;
  select * into _sub from public.subscriptions where org_id = _org_id for update;
  if _sub.id is null or _sub.status not in ('active', 'past_due') then
    raise exception '해지할 구독이 없습니다' using errcode = 'invalid_parameter_value';
  end if;
  -- 재결제가 진행 중이면 결과가 나올 때까지 바꾸지 않는다(결제와 해지가 엇갈리지 않게).
  if exists (select 1 from public.billing_payments
              where subscription_id = _sub.id and kind = 'renewal' and status = 'PENDING') then
    raise exception '결제가 처리 중입니다. 잠시 후 다시 시도해 주세요' using errcode = 'lock_not_available';
  end if;

  if _cancel then
    if _sub.current_period_end is not null and _sub.current_period_end > now() then
      update public.subscriptions
         set cancel_at_period_end = true, cancel_requested_at = now(), cancel_requested_by = auth.uid()
       where id = _sub.id returning * into _sub;
      insert into public.subscription_events (org_id, subscription_id, kind, actor, detail)
      values (_org_id, _sub.id, 'cancel_scheduled', auth.uid(),
              jsonb_build_object('access_until', _sub.current_period_end));
    else
      -- 이용기간이 이미 끝나 재결제를 기다리는(연체) 구독: 즉시 종료, 더 청구하지 않는다.
      update public.subscriptions
         set status = 'canceled', cancel_at_period_end = true, cancel_requested_at = now(),
             cancel_requested_by = auth.uid(), ended_at = now()
       where id = _sub.id returning * into _sub;
      insert into public.subscription_events (org_id, subscription_id, kind, actor, detail)
      values (_org_id, _sub.id, 'canceled', auth.uid(), jsonb_build_object('reason', 'canceled_while_past_due'));
    end if;
  else
    if not _sub.cancel_at_period_end or _sub.status <> 'active'
       or _sub.current_period_end is null or _sub.current_period_end <= now() then
      raise exception '되돌릴 해지 예약이 없습니다' using errcode = 'invalid_parameter_value';
    end if;
    update public.subscriptions
       set cancel_at_period_end = false, cancel_requested_at = null, cancel_requested_by = null
     where id = _sub.id returning * into _sub;
    insert into public.subscription_events (org_id, subscription_id, kind, actor, detail)
    values (_org_id, _sub.id, 'cancel_revoked', auth.uid(), '{}'::jsonb);
  end if;

  return jsonb_build_object('status', _sub.status, 'cancel_at_period_end', _sub.cancel_at_period_end,
                            'current_period_end', _sub.current_period_end, 'ended_at', _sub.ended_at);
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 3) Pro 포함 인원 집계 — consume_seat_for_session 교체
-- ─────────────────────────────────────────────────────────────────────────
-- 0044 와의 차이: 활성 Pro 구독이면 응시권을 차감하지 않는 것은 같고, 그 대신 주기별 사용 행을 남긴다.
-- 활성 구독 확인을 seat_enforced 보다 먼저 한다 — 과금 대상이 아닌 기존 조직이라도 Pro 면 집계한다.
-- 집계는 기록만이다. 초과해도 응시를 막지 않고, 장부를 차감하지 않고, 결제를 만들지 않는다.
create or replace function public.consume_seat_for_session(_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _sess public.exam_sessions;
  _exam public.exams;
  _org  public.organizations;
  _sub  public.subscriptions;
  _incl integer;
  _seq  integer;
  _bal  integer;
begin
  select * into _sess from public.exam_sessions where id = _session_id;
  select * into _exam from public.exams where id = _sess.exam_id;
  if coalesce(_exam.is_test_mode, false) then return; end if;

  -- 같은 조직의 동시 신청을 줄 세운다(응시권 마지막 1명분, Pro 순번 모두 이 잠금에 기댄다).
  select * into _org from public.organizations where id = _exam.org_id for update;

  select s.* into _sub from public.subscriptions s
   where s.org_id = _org.id and s.status = 'active'
     and s.current_period_end is not null and s.current_period_end > now()
   limit 1;
  if _sub.id is not null then
    -- 주기 시작이 비어 있는 옛 구독은 집계할 주기가 없다 → 기록 없이 통과(응시를 막지 않는다).
    if _sub.current_period_start is not null
       and not exists (select 1 from public.subscription_seat_usage where session_id = _session_id) then
      select p.included_applicants into _incl from public.plans p where p.id = _sub.plan_id;
      select coalesce(max(u.seq), 0) + 1 into _seq from public.subscription_seat_usage u
       where u.subscription_id = _sub.id and u.period_start = _sub.current_period_start;
      insert into public.subscription_seat_usage
        (org_id, subscription_id, period_start, period_end, session_id, seq, included)
      values (_org.id, _sub.id, _sub.current_period_start, _sub.current_period_end, _session_id, _seq,
              _incl is null or _seq <= _incl);
    end if;
    return;
  end if;

  if not coalesce(_org.seat_enforced, false) then return; end if;

  if exists (select 1 from public.seat_ledger where session_id = _session_id and reason = 'consume') then
    return;
  end if;

  _bal := coalesce((select sum(delta)::int from public.seat_ledger where org_id = _org.id), 0);
  if _bal <= 0 then
    raise exception '이 조직의 응시권이 모두 소진되었습니다. 시험 담당자에게 문의해 주세요.'
      using errcode = 'insufficient_privilege';
  end if;

  insert into public.seat_ledger (org_id, delta, reason, session_id, created_by)
  values (_org.id, -1, 'consume', _session_id, auth.uid());
end $$;
revoke all on function public.consume_seat_for_session(uuid) from public, anon, authenticated;

-- 현재 주기 사용량(화면용). 조직 관리자·운영자.
create or replace function public.org_subscription_usage(_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  _sub  public.subscriptions;
  _incl integer;
  _used integer;
  _over integer;
begin
  if not (public.is_org_admin(_org_id) or public.is_platform_admin()) then
    raise exception '권한이 없습니다' using errcode = 'insufficient_privilege';
  end if;
  select * into _sub from public.subscriptions where org_id = _org_id;
  if _sub.id is null or _sub.current_period_start is null then
    return null;
  end if;
  select p.included_applicants into _incl from public.plans p where p.id = _sub.plan_id;
  select count(*), count(*) filter (where not included) into _used, _over
    from public.subscription_seat_usage
   where subscription_id = _sub.id and period_start = _sub.current_period_start;
  return jsonb_build_object('period_start', _sub.current_period_start, 'period_end', _sub.current_period_end,
                            'included', _incl, 'used', _used, 'overage', _over);
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 5) 토스 결제 상태 반영(취소·환불) — 웹훅이 토스 결제 조회 결과로 부른다
-- ─────────────────────────────────────────────────────────────────────────
-- 입력은 웹훅 본문이 아니라 "서버가 토스에 다시 조회한" 결제 상태다.
-- 취소 금액은 절대값(총액 − 남은 금액)으로 받아 GREATEST 로만 키운다 → 중복·순서 역전에 같은 결과.

create or replace function public.billing_apply_payment_status(
  _order_id text, _payment_key text, _status text, _total integer, _balance integer, _now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _pay      public.billing_payments;
  _sub      public.subscriptions;
  _canceled integer;
  _new      text;
  _r        jsonb;
begin
  select * into _pay from public.billing_payments where order_id = _order_id for update;
  if _pay.id is null then return jsonb_build_object('result', 'not_found'); end if;
  if _total is distinct from _pay.amount
     or (_pay.payment_key is not null and _pay.payment_key is distinct from _payment_key) then
    return jsonb_build_object('result', 'mismatch');
  end if;

  -- 응답이 애매해 PENDING 으로 남은 재결제가 토스에서는 완료된 경우 → 확정 처리.
  if _pay.status = 'PENDING' then
    if _status in ('DONE', 'PARTIAL_CANCELED', 'CANCELED') then
      _r := public.billing_finalize_renewal(_order_id, true, _payment_key, _now, null, null, _now);
      select * into _pay from public.billing_payments where order_id = _order_id for update;
      if _status = 'DONE' then return jsonb_build_object('result', 'finalized'); end if;
    else
      return jsonb_build_object('result', 'ignored', 'reason', 'pending_' || lower(_status));
    end if;
  end if;
  if _pay.status = 'FAILED' then
    -- 우리 기록은 실패인데 토스가 결제됐다고 한다 → 자동으로 고치지 않고 사람이 본다.
    return jsonb_build_object('result', case when _status in ('DONE', 'PARTIAL_CANCELED', 'CANCELED')
                                             then 'anomaly' else 'ignored' end);
  end if;
  if _status not in ('DONE', 'PARTIAL_CANCELED', 'CANCELED') then
    return jsonb_build_object('result', 'ignored', 'reason', lower(_status));
  end if;

  _canceled := greatest(_pay.canceled_amount, least(_pay.amount, greatest(0, _total - coalesce(_balance, _total))));
  if _status = 'CANCELED' then _canceled := _pay.amount; end if;
  _new := case when _canceled >= _pay.amount then 'CANCELED'
               when _canceled > 0 then 'PARTIAL_CANCELED'
               else _pay.status end;
  if _new = _pay.status and _canceled = _pay.canceled_amount then
    update public.billing_payments set last_synced_at = _now where id = _pay.id;
    return jsonb_build_object('result', 'unchanged', 'status', _new);
  end if;

  update public.billing_payments
     set status = _new, canceled_amount = _canceled, last_synced_at = _now
   where id = _pay.id;

  insert into public.subscription_events (org_id, subscription_id, kind, order_id, detail)
  values (_pay.org_id, _pay.subscription_id,
          case when _new = 'CANCELED' then 'refunded' else 'partially_refunded' end, _pay.order_id,
          jsonb_build_object('canceled_amount', _canceled, 'amount', _pay.amount));

  -- 전액 환불된 결제가 지금 이용 중인 주기의 것이면 그 주기 이용을 끝내고 더 청구하지 않는다.
  -- 부분 환불은 이용기간을 바꾸지 않는다(정책 미정 — 기록만).
  if _new = 'CANCELED' and _pay.subscription_id is not null then
    select * into _sub from public.subscriptions where id = _pay.subscription_id for update;
    if _sub.id is not null and _sub.status in ('active', 'past_due')
       and _sub.current_period_end = _pay.period_end then
      update public.subscriptions
         set status = 'canceled', cancel_at_period_end = true, ended_at = _now
       where id = _sub.id;
    end if;
  end if;
  return jsonb_build_object('result', 'applied', 'status', _new, 'canceled_amount', _canceled);
end $$;

create or replace function public.seat_apply_payment_status(
  _order_id text, _payment_key text, _status text, _total integer, _balance integer, _now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _ord      public.seat_orders;
  _canceled integer;
  _unit     integer;
  _target   integer;
  _delta    integer;
  _bal      integer;
  _short    integer := 0;
  _new      text;
begin
  select * into _ord from public.seat_orders where order_id = _order_id for update;
  if _ord.id is null then return jsonb_build_object('result', 'not_found'); end if;
  if _total is distinct from _ord.amount
     or (_ord.payment_key is not null and _ord.payment_key is distinct from _payment_key) then
    return jsonb_build_object('result', 'mismatch');
  end if;
  if _ord.status not in ('DONE', 'PARTIAL_CANCELED', 'CANCELED') then
    -- 승인(confirm) 전 주문은 여기서 확정하지 않는다.
    return jsonb_build_object('result', 'ignored', 'reason', 'order_' || lower(_ord.status));
  end if;
  if _status not in ('DONE', 'PARTIAL_CANCELED', 'CANCELED') then
    return jsonb_build_object('result', 'ignored', 'reason', lower(_status));
  end if;

  _canceled := greatest(_ord.canceled_amount, least(_ord.amount, greatest(0, _total - coalesce(_balance, _total))));
  if _status = 'CANCELED' then _canceled := _ord.amount; end if;
  _unit   := _ord.amount / _ord.seats;                       -- 1명분 부가세 포함 금액(27,500)
  _target := least(_ord.seats, _canceled / _unit);            -- 다 채운 명분만 회수
  _delta  := _target - _ord.refunded_seats;
  _new := case when _canceled >= _ord.amount then 'CANCELED'
               when _canceled > 0 then 'PARTIAL_CANCELED'
               else _ord.status end;

  if _delta > 0 then
    -- 응시권 소비와 같은 잠금 순서(조직 행)로 잔액을 읽는다.
    perform 1 from public.organizations where id = _ord.org_id for update;
    _bal := coalesce((select sum(delta)::int from public.seat_ledger where org_id = _ord.org_id), 0);
    _short := greatest(0, _delta - greatest(_bal, 0));
    insert into public.seat_ledger (org_id, delta, reason, order_id, note)
    values (_ord.org_id, -_delta, 'refund', _ord.order_id,
            '토스 취소 반영 ' || _canceled || '원'
            || case when _short > 0 then ' · 이미 사용된 ' || _short || '명분 포함(잔액 음수) — 확인 필요' else '' end);
  end if;

  if _delta <= 0 and _new = _ord.status and _canceled = _ord.canceled_amount then
    update public.seat_orders set last_synced_at = _now where id = _ord.id;
    return jsonb_build_object('result', 'unchanged', 'status', _new);
  end if;

  update public.seat_orders
     set status = _new, canceled_amount = _canceled, refunded_seats = greatest(_ord.refunded_seats, _target),
         last_synced_at = _now
   where id = _ord.id;
  return jsonb_build_object('result', 'applied', 'status', _new, 'canceled_amount', _canceled,
                            'seats_removed', greatest(_delta, 0), 'used_seats_shortfall', _short,
                            'unmatched_amount', _canceled - _target * _unit);
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- 권한
-- ─────────────────────────────────────────────────────────────────────────
revoke all on function public.billing_period_end(timestamptz, integer) from public, anon;
grant execute on function public.billing_period_end(timestamptz, integer) to authenticated, service_role;
revoke all on function public.billing_retry_delay(integer) from public, anon;

do $$
declare f text;
begin
  foreach f in array array[
    'public.billing_due_subscriptions(timestamptz, integer)',
    'public.billing_claim_renewal(uuid, timestamptz, integer)',
    'public.billing_finalize_renewal(text, boolean, text, timestamptz, text, text, timestamptz)',
    'public.billing_apply_payment_status(text, text, text, integer, integer, timestamptz)',
    'public.seat_apply_payment_status(text, text, text, integer, integer, timestamptz)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

revoke all on function public.billing_set_cancel_at_period_end(uuid, boolean) from public, anon;
grant execute on function public.billing_set_cancel_at_period_end(uuid, boolean) to authenticated;
revoke all on function public.org_subscription_usage(uuid) from public, anon;
grant execute on function public.org_subscription_usage(uuid) to authenticated;
