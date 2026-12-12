#!/usr/bin/env bash
# 결제 Edge Function 안전장치를 실제로 띄워 HTTP 로 확인한다(로컬 전용, 키는 전부 가짜 값).
# DB·토스에 닿기 전에 끝나는 경로만 본다: 설정 없음 → 503, 인증 실패 → 401/403, 판매 스위치.
#   DENO=/path/to/deno ./supabase/tests/local/edge_gates.sh
set -uo pipefail
DENO="${DENO:-deno}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
PORT=8000
fail=0
check() { if [ "$1" = "$2" ]; then echo "  ✓ $3"; else echo "  ✗ $3 (기대 $2, 실제 $1)"; fail=1; fi; }

serve() {  # serve <function> [ENV=VAL ...]
  local fn="$1"; shift
  env -i PATH="$PATH" HOME="$HOME" DENO_DIR="${DENO_DIR:-}" DENO_CERT="${DENO_CERT:-}" \
    SUPABASE_URL=http://127.0.0.1:9 SUPABASE_ANON_KEY=dummy SUPABASE_SERVICE_ROLE_KEY=dummy "$@" \
    "$DENO" run --allow-net --allow-env --allow-read "$ROOT/supabase/functions/$fn/index.ts" >/dev/null 2>&1 &
  PID=$!
  for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT" && break; sleep 0.2; done
}
stop() { kill "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; }
code() { curl -s -o /tmp/edge_gate_body -w '%{http_code}' "$@"; }

echo "▶ billing-renew"
serve billing-renew
check "$(code -X POST http://127.0.0.1:$PORT)" 503 "BILLING_CRON_SECRET 없으면 실행 안 함"
stop
serve billing-renew BILLING_CRON_SECRET=cron-test-secret TOSS_SECRET_KEY=test_sk_dummy
check "$(code -X POST http://127.0.0.1:$PORT)" 403 "x-cron-secret 없으면 거부"
check "$(code -X POST -H 'x-cron-secret: wrong' http://127.0.0.1:$PORT)" 403 "x-cron-secret 틀리면 거부"
check "$(code http://127.0.0.1:$PORT)" 405 "GET 거부"
stop

echo "▶ toss-webhook"
serve toss-webhook
check "$(code -X POST -d '{}' http://127.0.0.1:$PORT)" 503 "보안 키 미설정이면 503(토스 재전송 대기)"
stop
serve toss-webhook TOSS_WEBHOOK_SECRET=whsec-test
NOW=$(date +%s)
check "$(code -X POST -d '{"eventType":"PAYMENT_STATUS_CHANGED"}' http://127.0.0.1:$PORT)" 401 "서명 없으면 401"
check "$(code -X POST -H "tosspayments-webhook-transmission-time: $NOW" -H 'tosspayments-webhook-signature: v1:AAAA' -d '{}' http://127.0.0.1:$PORT)" 401 "틀린 서명 401"
BODY='{"eventType":"PAYMENT_STATUS_CHANGED","data":{"paymentKey":"pk","orderId":"o"}}'
OLD=$((NOW - 600))
SIG=$(printf '%s' "$BODY:$OLD" | openssl dgst -sha256 -hmac whsec-test -binary | base64)
check "$(code -X POST -H "tosspayments-webhook-transmission-time: $OLD" -H "tosspayments-webhook-signature: v1:$SIG" -d "$BODY" http://127.0.0.1:$PORT)" 401 "올바른 서명이라도 10분 전 전송은 401(재생 차단)"
SIG=$(printf '%s' "$BODY:$NOW" | openssl dgst -sha256 -hmac whsec-test -binary | base64)
# 서명이 맞으면 DB 조회 단계로 넘어간다 — 여기서는 DB 가 없으니 500(토스가 재전송)이 정상
check "$(code -X POST -H "tosspayments-webhook-transmission-time: $NOW" -H "tosspayments-webhook-signature: v1:$SIG" -d "$BODY" http://127.0.0.1:$PORT)" 500 "올바른 서명은 통과해 DB 단계로(로컬엔 DB 없음 → 500 재전송)"
stop

echo "▶ seat-checkout 판매 스위치"
S='{"action":"status"}'
H=(-H 'Authorization: Bearer dummy' -H 'Content-Type: application/json')
serve seat-checkout TOSS_SECRET_KEY=test_sk_billing
check "$(code -X POST "${H[@]}" -d "$S" http://127.0.0.1:$PORT; cat /tmp/edge_gate_body)" '200{"enabled":false,"reason":"disabled"}' "스위치 꺼짐 → 판매 닫힘"
check "$(code -X POST "${H[@]}" -d '{"action":"create","orgId":"00000000-0000-0000-0000-000000000000","seats":1}' http://127.0.0.1:$PORT)" 503 "닫힘 상태에서 주문 생성 거부"
check "$(code -X POST "${H[@]}" -d '{"action":"confirm","orderId":"o","paymentKey":"p","amount":27500}' http://127.0.0.1:$PORT)" 503 "닫힘 상태에서 승인 거부"
stop
serve seat-checkout SEAT_SALES_ENABLED=true TOSS_SECRET_KEY=test_sk_billing
check "$(code -X POST "${H[@]}" -d "$S" http://127.0.0.1:$PORT; cat /tmp/edge_gate_body)" '200{"enabled":false,"reason":"no_payment_key"}' "전용 키 없으면 빌링 키로 대체하지 않고 닫힘"
stop
serve seat-checkout SEAT_SALES_ENABLED=true TOSS_SECRET_KEY=test_sk_same TOSS_PAYMENT_SECRET_KEY=test_sk_same
check "$(code -X POST "${H[@]}" -d "$S" http://127.0.0.1:$PORT; cat /tmp/edge_gate_body)" '200{"enabled":false,"reason":"same_as_billing_key"}' "전용 키가 빌링 키와 같으면 닫힘"
stop
serve seat-checkout SEAT_SALES_ENABLED=true TOSS_SECRET_KEY=test_sk_billing TOSS_PAYMENT_SECRET_KEY=test_sk_payment
check "$(code -X POST "${H[@]}" -d "$S" http://127.0.0.1:$PORT; cat /tmp/edge_gate_body)" '200{"enabled":true,"reason":null}' "스위치+전용 키 → 열림"
check "$(code -X POST -d "$S" http://127.0.0.1:$PORT)" 401 "로그인 토큰 없으면 401"
stop

echo "▶ billing-subscribe (Pro 는 응시권 스위치와 무관)"
serve billing-subscribe TOSS_SECRET_KEY=test_sk_billing
check "$(code -X POST "${H[@]}" -d '{}' http://127.0.0.1:$PORT)" 400 "빌링 키만으로 Pro 경로 동작(요청 검증 단계 도달)"
stop

rm -f /tmp/edge_gate_body
[ "$fail" = 0 ] && echo "✅ Edge Function 안전장치 통과" || { echo "❌ 실패"; exit 1; }
