// Pro 월 구독 자동 재결제 — 순수 로직(설계문서 §8: Edge Function 은 HTTP 껍데기만).
//
// "이 주기를 청구해도 되나"는 DB 함수 billing_claim_renewal 이 구독 행을 잠그고 결정한다(0048).
// 여기서는 선점된 시도를 토스에 보내고 결과를 billing_finalize_renewal 로 돌려준다.
//
// 이중 청구 방지의 세 겹
//   1) DB: 한 구독·한 주기에 살아 있는 시도는 하나(유니크 인덱스) + 임대(lease) 중인 시도는 건너뜀
//   2) 토스: 주문번호를 Idempotency-Key 로 보낸다 → 같은 시도를 다시 보내도 첫 응답만 돌아온다
//   3) 애매한 응답(네트워크 오류·5xx·409 처리 중)은 실패로 적지 않는다 → 임대가 끝나면
//      다음 실행이 "같은 주문번호"로 다시 보내 결과를 확정한다. 새 주문번호로 다시 청구하지 않는다.

import { PRO_PLAN, TossApiError, chargeBilling, withVat } from "./tossBilling.ts";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ClaimCharge {
  action: "charge";
  resume: boolean;
  order_id: string;
  order_name: string;
  amount: number;
  org_id: string;
  subscription_id: string;
  billing_key: string;
  customer_key: string;
  period_start: string;
  period_end: string;
  attempt: number;
}
export interface ClaimSkip {
  action: "skip";
  reason: string;
  order_id?: string;
}
export type Claim = ClaimCharge | ClaimSkip;

export interface FinalizeInput {
  orderId: string;
  ok: boolean;
  paymentKey?: string | null;
  approvedAt?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
}

/** DB 와의 경계. 운영은 supabase.rpc, 테스트는 실제 Postgres 함수를 부르는 구현을 넣는다. */
export interface RenewalStore {
  listDue(now: Date, limit: number): Promise<string[]>;
  claim(subscriptionId: string, now: Date): Promise<Claim>;
  finalize(input: FinalizeInput): Promise<unknown>;
}

export type Outcome =
  | { subscriptionId: string; result: "charged"; orderId: string; amount: number }
  | { subscriptionId: string; result: "failed"; orderId: string; code: string }
  | { subscriptionId: string; result: "pending"; orderId: string; reason: string }
  | { subscriptionId: string; result: "skipped"; reason: string }
  | { subscriptionId: string; result: "error"; message: string };

/** 토스 응답이 "확실한 실패"인가. 아니면(애매하면) PENDING 으로 남겨 같은 주문번호로 다시 확인한다. */
export function isDefiniteFailure(e: unknown): boolean {
  if (!(e instanceof TossApiError)) return false;           // 네트워크 오류·타임아웃 등
  if (e.status >= 500) return false;                         // 토스 내부 오류 — 결제됐을 수 있음
  if (e.status === 409) return false;                        // IDEMPOTENT_REQUEST_PROCESSING 등
  if (e.code === "IDEMPOTENT_REQUEST_PROCESSING") return false;
  return e.status >= 400;
}

export interface RunOptions {
  store: RenewalStore;
  fetchFn: FetchLike;
  secretKey: string;
  now?: Date;
  limit?: number;
  /** true 면 대상만 보고 선점·청구하지 않는다 */
  dryRun?: boolean;
}

export async function runRenewals(opts: RunOptions): Promise<Outcome[]> {
  const now = opts.now ?? new Date();
  const due = await opts.store.listDue(now, opts.limit ?? 20);
  if (opts.dryRun) return due.map((id) => ({ subscriptionId: id, result: "skipped", reason: "dry_run" }));

  // 화면·환불정책에 적힌 금액과 다르면 청구하지 않는다(카드사 심사: 페이지 금액 = 결제 금액).
  const expectedAmount = withVat(PRO_PLAN.supplyAmount);
  const out: Outcome[] = [];
  for (const id of due) {
    try {
      out.push(await renewOne(opts, id, now, expectedAmount));
    } catch (e) {
      out.push({ subscriptionId: id, result: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

async function renewOne(opts: RunOptions, id: string, now: Date, expectedAmount: number): Promise<Outcome> {
  const claim = await opts.store.claim(id, now);
  if (claim.action !== "charge") return { subscriptionId: id, result: "skipped", reason: claim.reason };

  if (claim.amount !== expectedAmount) {
    // 선점은 PENDING 으로 남는다 → 사람이 요금을 맞출 때까지 같은 구독은 재청구되지 않는다.
    return { subscriptionId: id, result: "pending", orderId: claim.order_id, reason: `amount_mismatch:${claim.amount}` };
  }

  try {
    const charged = await chargeBilling(opts.fetchFn, opts.secretKey, {
      billingKey: claim.billing_key,
      customerKey: claim.customer_key,
      amount: claim.amount,
      orderId: claim.order_id,
      orderName: claim.order_name,
    });
    if (charged.status !== "DONE" || charged.totalAmount !== claim.amount || charged.orderId !== claim.order_id) {
      // 승인 응답이 이상하면 확정하지 않는다. 웹훅·다음 실행에서 다시 확인.
      return { subscriptionId: id, result: "pending", orderId: claim.order_id, reason: "unexpected_response" };
    }
    await opts.store.finalize({
      orderId: claim.order_id, ok: true, paymentKey: charged.paymentKey, approvedAt: charged.approvedAt ?? null,
    });
    return { subscriptionId: id, result: "charged", orderId: claim.order_id, amount: claim.amount };
  } catch (e) {
    if (!isDefiniteFailure(e)) {
      return { subscriptionId: id, result: "pending", orderId: claim.order_id, reason: e instanceof TossApiError ? e.code : "network" };
    }
    const te = e as TossApiError;
    await opts.store.finalize({ orderId: claim.order_id, ok: false, failureCode: te.code, failureMessage: te.message });
    return { subscriptionId: id, result: "failed", orderId: claim.order_id, code: te.code };
  }
}

/** billing_period_end(SQL)과 같은 규칙: 한국 시간 기준일을 매달 유지, 그 달에 없으면 말일. */
export function nextPeriodEnd(start: Date, anchorDay: number): Date {
  const KST = 9 * 3600_000;
  const local = new Date(start.getTime() + KST);              // UTC 필드로 한국 벽시계를 읽는다
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const day = Math.min(Math.max(anchorDay, 1), last);
  const endLocal = Date.UTC(y, m, day, local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(), local.getUTCMilliseconds());
  return new Date(endLocal - KST);
}

/** 결제 시각의 한국 날짜(1~31) — 매달 결제 기준일. */
export function anchorDayOf(d: Date): number {
  return new Date(d.getTime() + 9 * 3600_000).getUTCDate();
}

/** 크론 호출 확인용 고정 시간 비교(길이 차이도 누설하지 않게 전체를 훑는다). */
export function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
