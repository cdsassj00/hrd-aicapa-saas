# 결제 운영 — 자동 재결제 · 해지 · 포함 인원 · 환불 반영

2026-12 결제 점검에서 나온 다섯 문제를 고친 뒤의 운영 문서입니다. **코드는 들어갔지만 운영에서 켜진 것은 없습니다.**
아래 "켜는 순서"의 각 단계는 사람이 승인하고 실행합니다.

## 무엇이 어떻게 동작하나

| 기능 | 어디서 | 켜지는 조건 |
|---|---|---|
| Pro 월 자동 재결제 | `billing-renew` 함수 → DB `billing_claim_renewal` / `billing_finalize_renewal` | `BILLING_CRON_SECRET` 설정 + 스케줄러 등록 |
| 해지 예약 | 결제 화면 버튼 → DB `billing_set_cancel_at_period_end` | 0048 적용 즉시 |
| Pro 포함 10명 집계 | DB `consume_seat_for_session` → `subscription_seat_usage` | 0048 적용 즉시(기록만) |
| 응시권 결제 | `seat-checkout` (판매 스위치) | `SEAT_SALES_ENABLED=true` + 일반 MID 전용 키 쌍 |
| 취소·환불 반영 | `toss-webhook` → DB `billing_apply_payment_status` / `seat_apply_payment_status` | 보안 키 설정 + 토스 개발자센터에 웹훅 URL 등록 |

### 자동 재결제 규칙
- 이용기간 끝 = 결제일의 **한국 날짜**를 매달 유지(기준일 `billing_anchor_day`). 1/31 → 2/28 → 3/31 → 4/30.
- 금액은 `plans.price_monthly × 1.1`. 화면 금액(319,000원)과 다르면 **청구하지 않고** 보류(PENDING) — 사람이 확인.
- 이중 청구 방지
  1. 한 구독·한 주기에 살아 있는 시도는 하나(유니크 인덱스 `billing_payments_one_live_renewal`).
  2. 선점 시 10분 임대. 임대 중이면 다른 실행은 건너뜀.
  3. 주문번호 = `pro-<조직12자>-<주기 시작 한국날짜>-r<시도>` 를 토스 `Idempotency-Key` 로 보냄(토스: 15일간 같은 응답).
  4. 네트워크 오류·5xx·409(처리 중)는 **실패로 적지 않음** → 임대가 끝나면 같은 주문번호로 다시 보내 결과 확정.
- 실패(카드 거절 등 4xx): 연체(`past_due`). 재시도 간격 +1일, +2일. **3회 실패하면 구독 종료**(추가 청구 없음).
- 해지 예약된 구독은 기간 끝에 결제 없이 종료. 단, 이미 보낸 시도가 남아 있으면 그 결과를 먼저 확정한다.

### 해지 예약
- 조직 관리자(org_owner/org_admin)만. 다른 조직·응시자는 DB 함수가 거부.
- 이용기간 중: `cancel_at_period_end=true`, 기간 끝까지 이용, 이후 청구 없음. 기간 끝 전에는 취소 가능.
- 연체 중: 즉시 종료(재시도 중단).
- 재결제 처리 중이면 "잠시 후 다시" — 결제와 해지가 엇갈리지 않게.
- 이력: `subscription_events`(화면 "구독 이력").

### Pro 포함 인원
- 활성 Pro 기간의 새 응시 1건 = `subscription_seat_usage` 1행. 주기 안 순번 ≤ 10 이면 포함, 넘으면 초과로 표시.
- **초과분은 기록만.** 응시를 막지 않고, 응시권 장부를 차감하지 않고, 결제를 만들지 않는다.
- 같은 세션 중복·테스트 모드는 집계 안 함. 동시 응시는 조직 행 잠금으로 순번이 겹치지 않는다.

### 취소·환불 반영
- 토스 웹훅 `PAYMENT_STATUS_CHANGED` 수신 → **서명(HMAC-SHA256, 보안 키) + 전송 시각 5분 이내** 확인 →
  우리 주문 조회 → **토스 결제 조회 API 로 재확인**(주문번호·결제키·금액·mId 대조) → DB 반영.
  웹훅 본문의 상태·금액은 쓰지 않는다.
- 취소 금액은 `총액 − 남은 금액`(절대값)을 받아 커지기만 한다 → 중복·순서 역전에 같은 결과.
- 응시권: 다 채운 1명분(27,500원) 단위로 장부에서 회수. 이미 사용된 명분까지 환불되면 잔액이 음수가 되고
  장부 메모에 "확인 필요"가 남는다(응시는 되돌리지 않음).
- Pro: 이용 중인 주기의 결제가 **전액** 환불되면 즉시 이용 종료·이후 청구 없음. **부분 환불은 기록만**(이용기간 그대로).
- 우리 기록은 실패인데 토스가 완료라고 하면 자동으로 고치지 않고 `anomaly` 로 로그만 남긴다.

## 켜는 순서 (모두 사람 승인 필요)

1. **PR 검토·병합** → `migrate-db` 가 0048 을, `deploy-functions` 가 함수를 운영에 반영.
   - 반영 직후에도 자동 재결제·웹훅·응시권 판매는 **꺼져 있다**(시크릿이 없으므로).
   - 해지 예약 버튼과 Pro 집계는 바로 동작한다.
2. **토스 확인**(상점관리자): 카드사별 승인 범위, `lrealvttu2` 가 이 서비스·응시권 상품을 포함하는지.
3. **웹훅**: 개발자센터 → 웹훅 → URL `https://eoeiqpgzoyltrawfflhj.supabase.co/functions/v1/toss-webhook`,
   이벤트 `PAYMENT_STATUS_CHANGED`. 보안 키를 `TOSS_WEBHOOK_SECRET` 에. 테스트 이벤트로 200 확인.
   - **미검증**: 토스 문서상 서명 키가 "보안 키"인지 명시가 약하다. 첫 테스트 이벤트로 401 이 나면 키 종류부터 확인.
4. **자동 재결제**: `BILLING_CRON_SECRET` 설정 → 먼저 `{"dryRun": true}` 로 대상만 확인 → 스케줄 등록.
   ```sql
   -- 예시(적용하지 않음). pg_cron + pg_net 확장이 필요. 매시 7분.
   select cron.schedule('billing-renew', '7 * * * *', $$
     select net.http_post(
       url := 'https://eoeiqpgzoyltrawfflhj.supabase.co/functions/v1/billing-renew',
       headers := jsonb_build_object('Content-Type', 'application/json',
                                     'Authorization', 'Bearer <anon key>',
                                     'x-cron-secret', '<BILLING_CRON_SECRET>'),
       body := '{}'::jsonb, timeout_milliseconds := 120000)
   $$);
   ```
   시크릿 값을 SQL 에 직접 쓰지 말고 Vault(`vault.decrypted_secrets`)에서 읽도록 바꿔 등록할 것.
5. **응시권 판매**(2번에서 승인 범위가 확인된 경우만): 일반 MID 키 쌍(`TOSS_PAYMENT_SECRET_KEY`,
   `VITE_TOSS_PAYMENT_CLIENT_KEY`) + `TOSS_PAYMENT_WEBHOOK_SECRET` + `SEAT_SALES_ENABLED=true`.
6. **소액 실결제 → 취소**로 전 과정 확인(재결제는 테스트 키로 기간을 당겨 확인).

## 아직 정하지 않은 것 (코드는 안전한 쪽으로 둠)

| 항목 | 지금 동작 | 정해야 할 것 |
|---|---|---|
| Pro 초과 인원 청구 | 기록만(자동 청구·차감 없음) | 월말 세금계산서? 응시권 차감? 응시 차단? |
| Pro 부분 환불 | 금액만 기록, 이용기간 그대로 | 기간 단축 여부 |
| 사용된 응시권 환불 | 장부 음수 + "확인 필요" | 환불 전 사용분 제외 규칙 |
| 재결제 3회 실패 | 구독 종료 | 유예 기간·안내 메일 |
| 재결제 실패 안내 | 화면 표시만 | 메일 발송 여부 |

## 로컬 검증 (도커 없이)

```bash
# 순정 Postgres 에 Supabase 최소 대역 + 전체 마이그레이션 → 검증
psql -d billtest -f supabase/tests/local/supabase_shim.sql
for f in supabase/migrations/*.sql; do psql -v ON_ERROR_STOP=1 -d billtest -f "$f"; done
DB_URL="dbname=billtest" ./scripts/db-guard.sh && DB_URL="dbname=billtest" ./scripts/db-test.sh
TEMPLATE_DB=billtest ./supabase/tests/local/billing_concurrency.sh
BILLING_TEST_PG=1 TEMPLATE_DB=billtest npx vitest run src/test/billingIntegration.test.ts
DENO=/path/to/deno ./supabase/tests/local/edge_gates.sh
```
