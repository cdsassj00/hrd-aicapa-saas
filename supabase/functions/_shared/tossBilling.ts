// 토스페이먼츠 빌링(카드 정기결제) — 순수 로직
//
// 흐름: 브라우저에서 requestBillingAuth(카드 등록) → successUrl 로 authKey·customerKey
//       → 서버가 authKey 로 빌링키 발급 → 빌링키로 첫 달 결제 → 다음 달부터 같은 빌링키로 재결제.
//
// 필요한 환경변수 (Supabase Edge Function Secrets)
//   TOSS_SECRET_KEY   개발자센터 → API 키 → 시크릿 키 (test_sk_... / live_sk_...)
// 프런트 빌드 변수 (Cloudflare Build variables)
//   VITE_TOSS_CLIENT_KEY  같은 화면의 클라이언트 키 (test_ck_... / live_ck_...)
//
// 설계문서 §8: 로직은 순수 모듈로, Edge Function 은 HTTP 껍데기만.
// fetch 를 주입받아 Deno 전역 없이도 테스트할 수 있다.

const API_HOST = "https://api.tosspayments.com";

/** 판매 단위. 랜딩(#pricing)·환불정책(refund.html)과 반드시 같은 값이어야 한다 —
 *  카드사 심사는 "페이지에 적힌 금액 = 실제 결제 금액"을 대조한다. */
export const PRO_PLAN = {
  code: "pro",
  orderName: "AI 역량평가 Pro 월 구독 (1개월)",
  /** 공급가(부가세 별도) */
  supplyAmount: 290_000,
} as const;

/** 부가세 10% 포함 결제 금액. 원 단위 절사 없이 정수로 떨어지는 금액만 판다. */
export function withVat(supplyAmount: number): number {
  if (!Number.isInteger(supplyAmount) || supplyAmount < 0) {
    throw new Error(`invalid supply amount: ${supplyAmount}`);
  }
  return Math.round(supplyAmount * 1.1);
}

/** 결제일 기준 1개월 제공. 1/31 결제 → 2/28(말일)처럼 달 끝을 넘기지 않는다. */
export function addOneMonth(from: Date): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** 주문번호: 토스 규칙(6~64자, 영숫자·-·_)을 지키고 조직·시점별로 유일. */
export function makeOrderId(orgId: string, now: Date): string {
  const ts = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  return `pro-${orgId.replace(/-/g, "").slice(0, 12)}-${ts}-${rand}`;
}

/** 시크릿 키 Basic 인증 헤더 — "시크릿키:" 를 base64. */
export function basicAuth(secretKey: string): string {
  return "Basic " + btoa(`${secretKey}:`);
}

export interface TossError {
  code: string;
  message: string;
}

export class TossApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

async function post<T>(fetchFn: FetchLike, secretKey: string, path: string, body: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: basicAuth(secretKey),
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetchFn(`${API_HOST}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data as Partial<TossError>;
    throw new TossApiError(res.status, e.code ?? "UNKNOWN", e.message ?? `toss ${path} ${res.status}`);
  }
  return data as T;
}

export interface BillingKeyResult {
  billingKey: string;
  customerKey: string;
  cardCompany?: string;
  cardNumber?: string;
  card?: { number?: string; issuerCode?: string };
}

/** authKey(카드 등록 결과) → 빌링키 발급. */
export function issueBillingKey(fetchFn: FetchLike, secretKey: string, authKey: string, customerKey: string) {
  return post<BillingKeyResult>(fetchFn, secretKey, "/v1/billing/authorizations/issue", { authKey, customerKey });
}

export interface ChargeInput {
  billingKey: string;
  customerKey: string;
  amount: number;
  orderId: string;
  orderName: string;
  customerEmail?: string;
  customerName?: string;
}

export interface ChargeResult {
  paymentKey: string;
  orderId: string;
  status: string;
  totalAmount: number;
  approvedAt?: string;
  card?: { number?: string; issuerCode?: string };
}

/** 빌링키로 결제 승인. orderId 를 멱등 키로 써서 재시도가 이중결제가 되지 않게 한다. */
export function chargeBilling(fetchFn: FetchLike, secretKey: string, input: ChargeInput) {
  const { billingKey, ...body } = input;
  return post<ChargeResult>(fetchFn, secretKey, `/v1/billing/${encodeURIComponent(billingKey)}`, body, input.orderId);
}

// ---------------------------------------------------------------------------
// 응시권(1명 = 1회 응시) 선불 구매 — 일반 결제(1회)
//
// 정기결제 심사 전에도 팔 수 있도록 결제창에서 한 번 결제하고, 서버가 승인(confirm)한다.
// 흐름: 서버가 주문 생성(금액 확정) → 브라우저 requestPayment → successUrl 로
//       paymentKey·orderId·amount → 서버가 주문 금액과 대조 후 /v1/payments/confirm.
// 일반결제 MID 의 키는 TOSS_PAYMENT_SECRET_KEY 에 둔다(없으면 TOSS_SECRET_KEY).
// ---------------------------------------------------------------------------

/** 단가는 랜딩(#pricing)·환불정책(refund.html)의 "1인당 25,000원(부가세 별도)"과 같아야 한다. */
export const SEAT_PRODUCT = {
  orderName: "AI 역량평가 응시권",
  /** 1명분 공급가(부가세 별도) */
  unitSupplyAmount: 25_000,
  /** 1회 결제 상한. 300명분 = 부가세 포함 8,250,000원 — 토스 심사 기준(1회 1,000만 원 미만)에 맞춘다.
   *  그보다 큰 수량은 기업 계약(세금계산서·계좌이체)으로 받는다. */
  maxSeatsPerOrder: 300,
} as const;

/** 수량 → 부가세 포함 결제 금액. 수량은 1 이상 정수만. */
export function seatAmount(seats: number): number {
  if (!Number.isInteger(seats) || seats < 1 || seats > SEAT_PRODUCT.maxSeatsPerOrder) {
    throw new Error(`invalid seats: ${seats}`);
  }
  return withVat(SEAT_PRODUCT.unitSupplyAmount * seats);
}

export function seatOrderName(seats: number): string {
  return `${SEAT_PRODUCT.orderName} ${seats}명분`;
}

export function makeSeatOrderId(orgId: string, now: Date): string {
  return makeOrderId(orgId, now).replace(/^pro-/, "seat-");
}

export interface ConfirmResult {
  paymentKey: string;
  orderId: string;
  status: string;
  totalAmount: number;
  approvedAt?: string;
  method?: string;
}

/** 결제창 결제를 승인한다. orderId 를 멱등 키로 써서 재시도가 이중 승인이 되지 않게 한다. */
export function confirmPayment(
  fetchFn: FetchLike, secretKey: string, input: { paymentKey: string; orderId: string; amount: number },
) {
  return post<ConfirmResult>(fetchFn, secretKey, "/v1/payments/confirm", input, input.orderId);
}

// ---------------------------------------------------------------------------
// 응시권 결제 판매 스위치
//
// 응시권(단건) 결제는 일반결제 MID 의 키로만 받는다. 예전에는 그 키가 없으면 빌링 MID 키로
// 대신 결제했는데, 빌링 계약(bill_aihrdye9r)은 단건결제 승인 범위로 확인되지 않았다 → 대체를 없앴다.
// 판매는 아래 셋이 모두 맞을 때만 열린다(하나라도 아니면 결제창을 열지도, 승인하지도 않는다).
//   1) SEAT_SALES_ENABLED = "true"  — 일반 MID 의 응시권 판매 승인 범위를 사람이 확인한 뒤 켠다
//   2) TOSS_PAYMENT_SECRET_KEY 가 있다
//   3) 그 키가 빌링 키(TOSS_SECRET_KEY)와 다르다 — 같은 키를 두 이름에 넣는 우회를 막는다
// ---------------------------------------------------------------------------

export type SeatGate =
  | { enabled: true; secretKey: string }
  | { enabled: false; reason: "disabled" | "no_payment_key" | "same_as_billing_key" };

export function seatSalesGate(env: (name: string) => string | undefined): SeatGate {
  if ((env("SEAT_SALES_ENABLED") ?? "").trim() !== "true") return { enabled: false, reason: "disabled" };
  const key = (env("TOSS_PAYMENT_SECRET_KEY") ?? "").trim();
  if (!key) return { enabled: false, reason: "no_payment_key" };
  const billing = (env("TOSS_SECRET_KEY") ?? "").trim();
  if (billing && billing === key) return { enabled: false, reason: "same_as_billing_key" };
  return { enabled: true, secretKey: key };
}

// ---------------------------------------------------------------------------
// 결제 조회 — 웹훅 본문을 믿지 않고 토스에 다시 물어 확정한다(토스 웹훅 가이드 권장).
// ---------------------------------------------------------------------------

export interface TossPayment {
  paymentKey: string;
  orderId: string;
  status: string;            // READY / IN_PROGRESS / WAITING_FOR_DEPOSIT / DONE / CANCELED / PARTIAL_CANCELED / ABORTED / EXPIRED
  totalAmount: number;       // 최초 결제 금액(취소해도 그대로)
  balanceAmount: number;     // 취소 후 남은 금액
  mId?: string;
  type?: string;             // NORMAL / BILLING / BRANDPAY
  cancels?: Array<{ cancelAmount: number; canceledAt?: string; transactionKey?: string; cancelStatus?: string }> | null;
}

export async function getPayment(fetchFn: FetchLike, secretKey: string, paymentKey: string): Promise<TossPayment> {
  const res = await fetchFn(`${API_HOST}/v1/payments/${encodeURIComponent(paymentKey)}`, {
    method: "GET",
    headers: { Authorization: basicAuth(secretKey) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data as Partial<TossError>;
    throw new TossApiError(res.status, e.code ?? "UNKNOWN", e.message ?? `toss get payment ${res.status}`);
  }
  return data as TossPayment;
}
