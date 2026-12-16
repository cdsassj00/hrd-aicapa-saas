// 결제 통합 테스트 — 실제 Postgres 함수(0048) + 실제 TS 오케스트레이션 + 모의 토스.
// 로컬 격리 DB 가 있을 때만 돈다(운영·스테이징에 연결하지 않는다):
//   BILLING_TEST_PG=1 PGHOST=/tmp PGPORT=55432 PGUSER=postgres TEMPLATE_DB=billtest npx vitest run src/test/billingIntegration.test.ts
// TEMPLATE_DB 는 supabase/tests/local/supabase_shim.sql + 전체 마이그레이션을 적용한 DB.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { runRenewals, nextPeriodEnd, type RenewalStore, type Claim } from '../../supabase/functions/_shared/billingRenewal';
import { verifySignature, signForTest, handlePaymentEvent, type WebhookDeps } from '../../supabase/functions/_shared/tossWebhook';

const ENABLED = process.env.BILLING_TEST_PG === '1';
const DB = `billint_${process.pid}`;
const lit = (v: unknown) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const psql = (sql: string, db = DB) =>
  execFileSync('psql', ['-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], { encoding: 'utf8' }).trim();
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- psql JSON 결과
const one = <T = any>(sql: string): T => JSON.parse(psql(sql) || 'null');

// 운영 함수(billing-renew/index.ts)가 supabase.rpc 로 부르는 것과 같은 DB 함수를 부른다.
const store: RenewalStore = {
  listDue: async (now, limit) => {
    const out = psql(`select coalesce(json_agg(x), '[]') from public.billing_due_subscriptions(${lit(now.toISOString())}, ${limit}) x`);
    return JSON.parse(out);
  },
  claim: async (id, now) => one<Claim>(`select public.billing_claim_renewal(${lit(id)}, ${lit(now.toISOString())})`),
  finalize: async (f) => one(`select public.billing_finalize_renewal(${lit(f.orderId)}, ${f.ok}, ${lit(f.paymentKey)}, ${lit(f.approvedAt)}, ${lit(f.failureCode)}, ${lit(f.failureMessage)})`),
};

describe.skipIf(!ENABLED)('결제 통합(실제 DB 함수 + 모의 토스)', () => {
  beforeAll(() => {
    psql(`create database ${DB} template ${process.env.TEMPLATE_DB ?? 'billtest'}`, 'postgres');
    psql(`
      insert into public.organizations (id, slug, name) values
        ('aaaaaaaa-0000-0000-0000-000000000001', 'it-a', 'A'), ('eeeeeeee-0000-0000-0000-000000000005', 'it-e', 'E');
      insert into public.subscriptions (id, org_id, plan_id, status, current_period_start, current_period_end, billing_anchor_day) values
        ('a0000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', (select id from plans where code='pro'),
         'active', '2026-01-31 01:00+00', '2026-02-28 01:00+00', 31);
      insert into public.billing_methods (org_id, customer_key, billing_key) values ('aaaaaaaa-0000-0000-0000-000000000001', 'ck-a', 'bk-a');
      insert into public.seat_orders (org_id, order_id, seats, amount, status, payment_key) values
        ('eeeeeeee-0000-0000-0000-000000000005', 'seat-it1', 2, 55000, 'DONE', 'pk-it1');
      insert into public.seat_ledger (org_id, delta, reason, order_id) values ('eeeeeeee-0000-0000-0000-000000000005', 2, 'purchase', 'seat-it1');
    `);
  });
  afterAll(() => { psql(`drop database if exists ${DB}`, 'postgres'); });

  it('재결제: 네트워크 오류 → PENDING 유지 → 같은 주문번호로 재전송 → 1회만 결제·기간 연장', async () => {
    const calls: Array<{ key: string; amount: number }> = [];
    let mode: 'network' | 'ok' = 'network';
    const toss = async (_url: string, init: RequestInit) => {
      const key = (init.headers as Record<string, string>)['Idempotency-Key'];
      calls.push({ key, amount: JSON.parse(String(init.body)).amount });
      if (mode === 'network') throw new TypeError('fetch failed');
      return new Response(JSON.stringify({ paymentKey: 'pk-r1', orderId: key, status: 'DONE', totalAmount: 319000 }), { status: 200 });
    };
    const t0 = new Date('2026-02-28T01:00:00Z');

    const first = await runRenewals({ store, fetchFn: toss, secretKey: 'test_sk', now: t0 });
    expect(first).toEqual([{ subscriptionId: 'a0000000-0000-0000-0000-00000000000a', result: 'pending', orderId: 'pro-aaaaaaaa0000-20260228-r1', reason: 'network' }]);

    // 임대(10분) 중에 다시 돌면 건드리지 않는다
    expect((await runRenewals({ store, fetchFn: toss, secretKey: 'test_sk', now: new Date(t0.getTime() + 5 * 60_000) }))[0])
      .toMatchObject({ result: 'skipped', reason: 'in_progress' });

    mode = 'ok';
    const second = await runRenewals({ store, fetchFn: toss, secretKey: 'test_sk', now: new Date(t0.getTime() + 11 * 60_000) });
    expect(second[0]).toMatchObject({ result: 'charged', orderId: 'pro-aaaaaaaa0000-20260228-r1', amount: 319000 });
    expect(calls.map((c) => c.key)).toEqual(['pro-aaaaaaaa0000-20260228-r1', 'pro-aaaaaaaa0000-20260228-r1']);

    expect(psql(`select status || '|' || current_period_end from public.subscriptions where id = 'a0000000-0000-0000-0000-00000000000a'`))
      .toBe('active|2026-03-31 01:00:00+00');
    expect(psql(`select count(*) filter (where status='DONE') || '/' || count(*) from public.billing_payments`)).toBe('1/1');

    // 같은 시점에 또 돌아도 청구 없음
    const third = await runRenewals({ store, fetchFn: toss, secretKey: 'test_sk', now: new Date(t0.getTime() + 20 * 60_000) });
    expect(third).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it('웹훅: 서명 검증 → 토스 재조회 → DB 반영, 재전송·위조는 무변경', async () => {
    const secret = 'webhook-security-key';
    const now = new Date();
    const t = String(Math.floor(now.getTime() / 1000));
    const body = JSON.stringify({ eventType: 'PAYMENT_STATUS_CHANGED', createdAt: now.toISOString(),
      data: { paymentKey: 'pk-it1', orderId: 'seat-it1', status: 'CANCELED', totalAmount: 55000, balanceAmount: 0 } });
    const sig = await signForTest(body, t, secret);

    // 운영 함수(toss-webhook/index.ts)와 같은 배선: 주문 조회 → 결제 조회 → DB 함수
    const deps: WebhookDeps = {
      findOrder: async (orderId) => {
        const bp = one(`select row_to_json(x) from (select order_id, amount, payment_key from billing_payments where order_id = ${lit(orderId)}) x`);
        if (bp) return { ledger: 'billing', ...bp };
        const so = one(`select row_to_json(x) from (select order_id, amount, payment_key from seat_orders where order_id = ${lit(orderId)}) x`);
        return so ? { ledger: 'seat', ...so } : null;
      },
      // 토스 조회 결과: 실제로는 부분 취소(1명분). 웹훅 본문의 CANCELED 와 다르다 → 조회 결과를 따라야 한다.
      getPayment: async () => ({ paymentKey: 'pk-it1', orderId: 'seat-it1', status: 'PARTIAL_CANCELED', totalAmount: 55000, balanceAmount: 27500 }),
      apply: async (ledger, p) => one(`select public.${ledger === 'billing' ? 'billing' : 'seat'}_apply_payment_status(${lit(p.orderId)}, ${lit(p.paymentKey)}, ${lit(p.status)}, ${p.total}, ${p.balance})`),
    };

    expect(await verifySignature(body, sig, t, [secret], now)).toEqual({ ok: true });
    const r = await handlePaymentEvent(body, deps);
    expect(r).toMatchObject({ httpStatus: 200, result: 'applied' });
    expect(psql(`select status || '|' || refunded_seats || '|' || canceled_amount from seat_orders where order_id = 'seat-it1'`))
      .toBe('PARTIAL_CANCELED|1|27500');
    expect(psql(`select sum(delta) from seat_ledger where org_id = 'eeeeeeee-0000-0000-0000-000000000005'`)).toBe('1');

    // 재전송(같은 이벤트) → 무변경
    expect((await handlePaymentEvent(body, deps)).detail).toMatchObject({ result: 'unchanged' });
    expect(psql(`select count(*) from seat_ledger where order_id = 'seat-it1' and reason = 'refund'`)).toBe('1');

    // 위조: 본문을 바꾸면 서명 검증에서 막힌다(운영 함수는 여기서 401 로 끝나 DB 에 닿지 않음)
    expect((await verifySignature(body.replace('seat-it1', 'seat-it2'), sig, t, [secret], now)).ok).toBe(false);
  });

  it('주기 계산: SQL billing_period_end 와 TS nextPeriodEnd 가 3년치 날짜에서 일치', () => {
    const starts: Date[] = [];
    for (let ms = Date.parse('2026-01-01T00:00:00Z'); ms < Date.parse('2029-01-01T00:00:00Z'); ms += 37 * 3600_000 + 17 * 60_000) {
      starts.push(new Date(ms));
    }
    const anchors = [1, 15, 28, 29, 30, 31];
    const rows = starts.flatMap((d, i) => [anchors[i % anchors.length]].map((a) => `(${lit(d.toISOString())}::timestamptz, ${a})`));
    const sqlOut: string[] = JSON.parse(psql(
      `select json_agg(to_char(public.billing_period_end(s, a) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') order by n)
         from (select s, a, row_number() over () n from (values ${rows.join(',')}) v(s, a)) x`));
    const tsOut = starts.map((d, i) => nextPeriodEnd(d, anchors[i % anchors.length]).toISOString());
    expect(sqlOut.length).toBe(tsOut.length);
    expect(sqlOut).toEqual(tsOut);
  });
});
