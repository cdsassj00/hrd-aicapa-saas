#!/usr/bin/env bash
# 결제 동시성 검사(로컬 전용). 마이그레이션이 적용된 DB 를 템플릿으로 일회용 DB 를 만들고,
# 여러 psql 세션을 동시에 띄워 "같은 주기 청구 / 같은 결과 확정 / 같은 환불 / 동시 응시"가
# 한 번만 반영되는지 본다. 끝나면 일회용 DB 를 지운다.
#
#   PGHOST=/tmp PGPORT=55432 PGUSER=postgres TEMPLATE_DB=billtest ./supabase/tests/local/billing_concurrency.sh
set -euo pipefail
TEMPLATE_DB="${TEMPLATE_DB:-billtest}"
DB="billconc_$$"
N="${N:-12}"
psql -q -d postgres -c "create database $DB template $TEMPLATE_DB"
trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
q() { psql -X -q -tA -v ON_ERROR_STOP=1 -d "$DB" -c "$1"; }

q "
insert into public.organizations (id, slug, name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cc-a', 'A'), ('dddddddd-0000-0000-0000-000000000004', 'cc-d', 'D');
insert into public.subscriptions (id, org_id, plan_id, status, current_period_start, current_period_end, billing_anchor_day) values
  ('a0000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', (select id from plans where code='pro'),
   'active', '2026-01-31 01:00+00', '2026-02-28 01:00+00', 31),
  ('d0000000-0000-0000-0000-00000000000d', 'dddddddd-0000-0000-0000-000000000004', (select id from plans where code='pro'),
   'active', now() - interval '1 day', now() + interval '29 days', 1);
insert into public.billing_methods (org_id, customer_key, billing_key) values ('aaaaaaaa-0000-0000-0000-000000000001', 'ck', 'bk');
insert into public.exams (id, org_id, title) values ('d1000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000004', 'x');
insert into public.exam_sessions (id, exam_id)
  select ('d1000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'd1000000-0000-0000-0000-000000000001' from generate_series(1, 20) g;
insert into public.seat_orders (org_id, order_id, seats, amount, status, payment_key) values
  ('dddddddd-0000-0000-0000-000000000004', 'seat-c1', 4, 110000, 'DONE', 'pk-c1');
insert into public.seat_ledger (org_id, delta, reason, order_id) values ('dddddddd-0000-0000-0000-000000000004', 4, 'purchase', 'seat-c1');
"

fail=0
check() { if [ "$1" = "$2" ]; then echo "  ✓ $3"; else echo "  ✗ $3 (기대 $2, 실제 $1)"; fail=1; fi; }

echo "▶ 1. 같은 구독을 $N 개 세션이 동시에 선점"
for i in $(seq 1 "$N"); do
  q "select public.billing_claim_renewal('a0000000-0000-0000-0000-00000000000a', '2026-02-28 01:00+00')->>'action'" > "/tmp/$DB.claim.$i" &
done; wait
check "$(cat /tmp/$DB.claim.* | grep -c '^charge$')" 1 "청구는 정확히 1건"
check "$(q "select count(*) from billing_payments where subscription_id='a0000000-0000-0000-0000-00000000000a'")" 1 "시도 행 1개"

echo "▶ 2. 같은 결과를 $N 개 세션이 동시에 확정"
for i in $(seq 1 "$N"); do
  q "select public.billing_finalize_renewal('pro-aaaaaaaa0000-20260228-r1', true, 'pk')->>'result'" > "/tmp/$DB.fin.$i" &
done; wait
check "$(cat /tmp/$DB.fin.* | grep -c '^done$')" 1 "확정은 1번"
check "$(q "select current_period_end = '2026-03-31 01:00+00' from subscriptions where id='a0000000-0000-0000-0000-00000000000a'")" t "기간은 한 번만 연장(3/31)"
check "$(q "select count(*) from subscription_events where kind='renewed'")" 1 "갱신 이력 1건"

echo "▶ 3. 20명이 동시에 응시(Pro 포함 10명)"
for g in $(seq 1 20); do
  q "select public.consume_seat_for_session('d1000000-0000-0000-0000-$(printf %012d $g)')" >/dev/null &
done; wait
check "$(q "select count(*) || '/' || count(distinct seq) || '/' || max(seq) || '/' || count(*) filter (where included) from subscription_seat_usage")" "20/20/20/10" "순번 1~20 중복 없음, 포함 10"

echo "▶ 4. 같은 전액 취소를 $N 개 세션이 동시에 반영"
for i in $(seq 1 "$N"); do
  q "select public.seat_apply_payment_status('seat-c1', 'pk-c1', 'CANCELED', 110000, 0)->>'result'" > "/tmp/$DB.ref.$i" &
done; wait
check "$(cat /tmp/$DB.ref.* | grep -c '^applied$')" 1 "반영은 1번"
check "$(q "select count(*) || '/' || sum(delta) from seat_ledger where order_id='seat-c1' and reason='refund'")" "1/-4" "회수 행 1개, -4명분"

rm -f /tmp/$DB.*
[ "$fail" = 0 ] && echo "✅ 동시성 검사 통과" || { echo "❌ 동시성 검사 실패"; exit 1; }
