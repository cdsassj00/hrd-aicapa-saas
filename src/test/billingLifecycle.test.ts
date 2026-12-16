import { describe, it, expect, vi } from 'vitest';
import {
  runRenewals, isDefiniteFailure, nextPeriodEnd, anchorDayOf, safeEqual,
  type RenewalStore, type Claim, type FinalizeInput,
} from '../../supabase/functions/_shared/billingRenewal';
import { TossApiError, seatSalesGate, getPayment } from '../../supabase/functions/_shared/tossBilling';
import {
  verifySignature, signForTest, handlePaymentEvent, parseTransmissionTime, type WebhookDeps,
} from '../../supabase/functions/_shared/tossWebhook';
import { subscriptionState, resolveSeatClientKey, paymentLabel } from '@/lib/billingStatus';

const charge = (over: Partial<Extract<Claim, { action: 'charge' }>> = {}): Claim => ({
  action: 'charge', resume: false, order_id: 'pro-abc-20260131-r1', order_name: 'AI 역량평가 Pro 월 구독 (1개월)',
  amount: 319_000, org_id: 'o', subscription_id: 's1', billing_key: 'bk', customer_key: 'ck',
  period_start: '2026-01-31T00:00:00Z', period_end: '2026-02-28T00:00:00Z', attempt: 1, ...over,
});

function store(claims: Claim[]) {
  const finalized: FinalizeInput[] = [];
  const s: RenewalStore = {
    listDue: async () => claims.map((_, i) => `s${i + 1}`),
    claim: async (id) => claims[Number(id.slice(1)) - 1],
    finalize: async (f) => { finalized.push(f); return null; },
  };
  return { s, finalized };
}

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('자동 재결제 runRenewals', () => {
  it('성공: 주문번호를 멱등 키로 보내고 DONE 으로 확정', async () => {
    const { s, finalized } = store([charge()]);
    const fetchFn = vi.fn(async (_u: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('pro-abc-20260131-r1');
      expect(JSON.parse(String(init.body)).amount).toBe(319_000);
      return ok({ paymentKey: 'pk', orderId: 'pro-abc-20260131-r1', status: 'DONE', totalAmount: 319_000 });
    });
    const out = await runRenewals({ store: s, fetchFn, secretKey: 'sk' });
    expect(out[0]).toMatchObject({ result: 'charged', amount: 319_000 });
    expect(finalized).toEqual([{ orderId: 'pro-abc-20260131-r1', ok: true, paymentKey: 'pk', approvedAt: null }]);
  });

  it('카드 거절(4xx)은 실패로 확정', async () => {
    const { s, finalized } = store([charge()]);
    const fetchFn = async () => ok({ code: 'REJECT_CARD_COMPANY', message: '거절' }, 400);
    const out = await runRenewals({ store: s, fetchFn, secretKey: 'sk' });
    expect(out[0]).toMatchObject({ result: 'failed', code: 'REJECT_CARD_COMPANY' });
    expect(finalized[0]).toMatchObject({ ok: false, failureCode: 'REJECT_CARD_COMPANY' });
  });

  it.each([
    ['네트워크 오류', async () => { throw new TypeError('fetch failed'); }],
    ['토스 5xx', async () => ok({ code: 'FAILED_INTERNAL_SYSTEM_PROCESSING' }, 500)],
    ['멱등 처리 중 409', async () => ok({ code: 'IDEMPOTENT_REQUEST_PROCESSING' }, 409)],
  ])('%s 는 실패로 적지 않고 PENDING 유지(같은 주문번호로 재확인)', async (_n, fetchFn) => {
    const { s, finalized } = store([charge()]);
    const out = await runRenewals({ store: s, fetchFn: fetchFn as never, secretKey: 'sk' });
    expect(out[0].result).toBe('pending');
    expect(finalized).toEqual([]);
  });

  it('응답 금액·주문번호가 다르면 확정하지 않음', async () => {
    const { s, finalized } = store([charge()]);
    const fetchFn = async () => ok({ paymentKey: 'pk', orderId: 'other', status: 'DONE', totalAmount: 319_000 });
    expect((await runRenewals({ store: s, fetchFn, secretKey: 'sk' }))[0]).toMatchObject({ result: 'pending', reason: 'unexpected_response' });
    expect(finalized).toEqual([]);
  });

  it('DB 요금이 화면 금액(319,000원)과 다르면 토스를 부르지 않음', async () => {
    const { s } = store([charge({ amount: 330_000 })]);
    const fetchFn = vi.fn();
    const out = await runRenewals({ store: s, fetchFn, secretKey: 'sk' });
    expect(out[0]).toMatchObject({ result: 'pending' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('선점 거절(skip)·dryRun 은 토스를 부르지 않음', async () => {
    const { s } = store([{ action: 'skip', reason: 'in_progress' }]);
    const fetchFn = vi.fn();
    expect((await runRenewals({ store: s, fetchFn, secretKey: 'sk' }))[0]).toMatchObject({ result: 'skipped', reason: 'in_progress' });
    expect((await runRenewals({ store: store([charge()]).s, fetchFn, secretKey: 'sk', dryRun: true }))[0].result).toBe('skipped');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('한 구독의 DB 오류가 다른 구독 처리를 막지 않음', async () => {
    const s: RenewalStore = {
      listDue: async () => ['a', 'b'],
      claim: async (id) => { if (id === 'a') throw new Error('db down'); return { action: 'skip', reason: 'not_due' }; },
      finalize: async () => null,
    };
    const out = await runRenewals({ store: s, fetchFn: vi.fn(), secretKey: 'sk' });
    expect(out.map((o) => o.result)).toEqual(['error', 'skipped']);
  });

  it('isDefiniteFailure 분류', () => {
    expect(isDefiniteFailure(new TossApiError(400, 'X', ''))).toBe(true);
    expect(isDefiniteFailure(new TossApiError(403, 'X', ''))).toBe(true);
    expect(isDefiniteFailure(new TossApiError(409, 'IDEMPOTENT_REQUEST_PROCESSING', ''))).toBe(false);
    expect(isDefiniteFailure(new TossApiError(502, 'X', ''))).toBe(false);
    expect(isDefiniteFailure(new Error('timeout'))).toBe(false);
  });
});

describe('주기 계산(한국 시간 기준일 유지)', () => {
  // 한국 시간 1/31 10:00 = UTC 1/31 01:00
  const jan31 = new Date('2026-01-31T01:00:00Z');
  it('1/31 → 2/28 → 3/31 → 4/30 (짧은 달 뒤에도 기준일로 복귀)', () => {
    const a = anchorDayOf(jan31);
    expect(a).toBe(31);
    const feb = nextPeriodEnd(jan31, a);
    const mar = nextPeriodEnd(feb, a);
    const apr = nextPeriodEnd(mar, a);
    expect([feb, mar, apr].map((d) => d.toISOString())).toEqual([
      '2026-02-28T01:00:00.000Z', '2026-03-31T01:00:00.000Z', '2026-04-30T01:00:00.000Z',
    ]);
  });
  it('윤년 2월 29일(한국 1/31 00:30 시작 → 한국 2/29 00:30)', () => {
    const end = nextPeriodEnd(new Date('2028-01-30T15:30:00Z'), 31);
    const kst = new Date(end.getTime() + 9 * 3600_000).toISOString();
    expect(kst).toBe('2028-02-29T00:30:00.000Z');          // 한국 벽시계
    expect(end.toISOString()).toBe('2028-02-28T15:30:00.000Z');
  });
  it('UTC 와 한국 날짜가 다른 시각(한국 2/1 00:30 = UTC 1/31 15:30)', () => {
    const d = new Date('2026-01-31T15:30:00Z');
    expect(anchorDayOf(d)).toBe(1);
    expect(nextPeriodEnd(d, 1).toISOString()).toBe('2026-02-28T15:30:00.000Z'); // 한국 3/1 00:30
  });
  it('12월 → 다음 해 1월', () => {
    expect(nextPeriodEnd(new Date('2026-12-15T03:00:00Z'), 15).toISOString()).toBe('2027-01-15T03:00:00.000Z');
  });
  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', 'x')).toBe(false);
  });
});

describe('응시권 판매 스위치(빌링 키 대체 없음)', () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  it('스위치·전용 키가 모두 있어야 열림', () => {
    expect(seatSalesGate(env({ SEAT_SALES_ENABLED: 'true', TOSS_PAYMENT_SECRET_KEY: 'p', TOSS_SECRET_KEY: 'b' })))
      .toEqual({ enabled: true, secretKey: 'p' });
  });
  it('전용 키가 없으면 빌링 키가 있어도 닫힘', () => {
    expect(seatSalesGate(env({ SEAT_SALES_ENABLED: 'true', TOSS_SECRET_KEY: 'b' }))).toEqual({ enabled: false, reason: 'no_payment_key' });
  });
  it('전용 키가 빌링 키와 같으면 닫힘', () => {
    expect(seatSalesGate(env({ SEAT_SALES_ENABLED: 'true', TOSS_PAYMENT_SECRET_KEY: 'b', TOSS_SECRET_KEY: 'b' })))
      .toEqual({ enabled: false, reason: 'same_as_billing_key' });
  });
  it('판매 승인 확인 스위치가 꺼져 있으면 닫힘', () => {
    expect(seatSalesGate(env({ TOSS_PAYMENT_SECRET_KEY: 'p' })).enabled).toBe(false);
    expect(seatSalesGate(env({ SEAT_SALES_ENABLED: '1', TOSS_PAYMENT_SECRET_KEY: 'p' })).enabled).toBe(false);
  });
  it('브라우저 키도 대체하지 않음', () => {
    expect(resolveSeatClientKey(undefined, 'billing')).toBe('');
    expect(resolveSeatClientKey(' billing ', 'billing')).toBe('');
    expect(resolveSeatClientKey('pay', 'billing')).toBe('pay');
  });
});

describe('토스 웹훅 서명', () => {
  const now = new Date('2026-12-12T05:00:00Z');
  const t = String(Math.floor(now.getTime() / 1000));
  const body = '{"eventType":"PAYMENT_STATUS_CHANGED","data":{"paymentKey":"pk","orderId":"o"}}';

  it('맞는 서명 통과 · 여러 서명 중 하나만 맞아도 통과', async () => {
    const sig = await signForTest(body, t, 'secret-billing');
    expect(await verifySignature(body, sig, t, ['secret-billing'], now)).toEqual({ ok: true });
    expect(await verifySignature(body, `v1:AAAA,${sig}`, t, ['x', 'secret-billing'], now)).toEqual({ ok: true });
  });
  it('본문 변조·다른 키·서명 누락은 거부', async () => {
    const sig = await signForTest(body, t, 'secret-billing');
    expect((await verifySignature(body.replace('pk', 'pk2'), sig, t, ['secret-billing'], now)).ok).toBe(false);
    expect((await verifySignature(body, sig, t, ['other'], now)).ok).toBe(false);
    expect(await verifySignature(body, null, t, ['secret-billing'], now)).toEqual({ ok: false, reason: 'missing' });
  });
  it('전송 시각이 5분 넘게 차이 나면 거부(재생 공격)', async () => {
    const old = String(Math.floor(now.getTime() / 1000) - 301);
    const sig = await signForTest(body, old, 'k');
    expect(await verifySignature(body, sig, old, ['k'], now)).toEqual({ ok: false, reason: 'stale' });
  });
  it('전송 시각 형식', () => {
    expect(parseTransmissionTime('1700000000')).toBe(1_700_000_000_000);
    expect(parseTransmissionTime('1700000000000')).toBe(1_700_000_000_000);
    expect(parseTransmissionTime('2026-12-12T05:00:00Z')).toBe(Date.parse('2026-12-12T05:00:00Z'));
    expect(parseTransmissionTime('nope')).toBeNull();
  });
});

describe('토스 웹훅 처리(결제 재조회 후 반영)', () => {
  const event = (data: object) => JSON.stringify({ eventType: 'PAYMENT_STATUS_CHANGED', createdAt: 'x', data });
  const deps = (over: Partial<WebhookDeps> = {}) => {
    const applied: unknown[] = [];
    const d: WebhookDeps = {
      findOrder: async (id) => id === 'seat-1' ? { ledger: 'seat', order_id: 'seat-1', amount: 55_000, payment_key: 'pk' } : null,
      getPayment: async () => ({ paymentKey: 'pk', orderId: 'seat-1', status: 'PARTIAL_CANCELED', totalAmount: 55_000, balanceAmount: 27_500 }),
      apply: async (_l, p) => { applied.push(p); return { ok: true }; },
      ...over,
    };
    return { d, applied };
  };

  it('본문 status 가 아니라 토스 조회 결과를 반영', async () => {
    const { d, applied } = deps();
    const r = await handlePaymentEvent(event({ paymentKey: 'pk', orderId: 'seat-1', status: 'CANCELED', totalAmount: 1 }), d);
    expect(r).toMatchObject({ httpStatus: 200, result: 'applied' });
    expect(applied).toEqual([{ orderId: 'seat-1', paymentKey: 'pk', status: 'PARTIAL_CANCELED', total: 55_000, balance: 27_500 }]);
  });
  it('모르는 주문·결제키 불일치·조회 금액 불일치·mId 불일치는 반영 안 함(200)', async () => {
    expect((await handlePaymentEvent(event({ paymentKey: 'pk', orderId: 'nope' }), deps().d)).result).toBe('ignored_unknown_order');
    expect((await handlePaymentEvent(event({ paymentKey: 'other', orderId: 'seat-1' }), deps().d)).result).toBe('ignored_payment_key_mismatch');
    const amt = deps({ getPayment: async () => ({ paymentKey: 'pk', orderId: 'seat-1', status: 'CANCELED', totalAmount: 1, balanceAmount: 0 }) });
    expect((await handlePaymentEvent(event({ paymentKey: 'pk', orderId: 'seat-1' }), amt.d)).result).toBe('ignored_amount_mismatch');
    expect(amt.applied).toEqual([]);
    const mid = deps({ expectedMid: { seat: 'lrealvttu2' }, getPayment: async () => ({ paymentKey: 'pk', orderId: 'seat-1', status: 'CANCELED', totalAmount: 55_000, balanceAmount: 0, mId: 'bill_aihrdye9r' }) });
    expect((await handlePaymentEvent(event({ paymentKey: 'pk', orderId: 'seat-1' }), mid.d)).result).toBe('ignored_mid_mismatch');
  });
  it('토스 조회가 일시 실패하면 500(토스 재전송), 4xx 면 200', async () => {
    const net = deps({ getPayment: async () => { throw new TypeError('fetch failed'); } });
    expect((await handlePaymentEvent(event({ paymentKey: 'pk', orderId: 'seat-1' }), net.d)).httpStatus).toBe(500);
    const nf = deps({ getPayment: async () => { throw new TossApiError(404, 'NOT_FOUND_PAYMENT', ''); } });
    expect((await handlePaymentEvent(event({ paymentKey: 'pk', orderId: 'seat-1' }), nf.d)).httpStatus).toBe(200);
  });
  it('다른 이벤트·깨진 JSON 은 무시', async () => {
    expect((await handlePaymentEvent('{', deps().d)).result).toBe('ignored_bad_json');
    expect((await handlePaymentEvent(JSON.stringify({ eventType: 'DEPOSIT_CALLBACK' }), deps().d)).result).toBe('ignored_event_type');
  });
  it('getPayment 는 결제키 조회 API 를 Basic 인증으로 부른다', async () => {
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://api.tosspayments.com/v1/payments/pk%2F1');
      expect(init.method).toBe('GET');
      expect((init.headers as Record<string, string>).Authorization).toBe('Basic ' + btoa('sk:'));
      return ok({ paymentKey: 'pk/1', orderId: 'o', status: 'DONE', totalAmount: 1, balanceAmount: 1 });
    });
    expect((await getPayment(fetchFn, 'sk', 'pk/1')).status).toBe('DONE');
  });
});

describe('결제 화면 상태', () => {
  const now = new Date('2026-12-12T00:00:00Z');
  it('해지 예약·연체·종료 표시', () => {
    expect(subscriptionState({ status: 'active', current_period_end: '2027-01-01T00:00:00Z', cancel_at_period_end: false }, now).kind).toBe('active');
    expect(subscriptionState({ status: 'active', current_period_end: '2027-01-01T00:00:00Z', cancel_at_period_end: true }, now).kind).toBe('cancel_scheduled');
    expect(subscriptionState({ status: 'past_due', current_period_end: '2026-12-01T00:00:00Z', cancel_at_period_end: false }, now).kind).toBe('past_due');
    expect(subscriptionState({ status: 'canceled', current_period_end: '2027-01-01T00:00:00Z', cancel_at_period_end: true }, now).kind).toBe('ended');
    expect(subscriptionState(null, now).kind).toBe('none');
    expect(paymentLabel('PARTIAL_CANCELED')).toBe('부분 환불');
  });
});
