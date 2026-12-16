// 토스 웹훅(PAYMENT_STATUS_CHANGED) 처리 — 순수 로직.
//
// 토스 공식 가이드(docs.tosspayments.com/guides/v2/webhook, reference/using-api/webhook-events) 기준:
//   · 헤더 tosspayments-webhook-signature: "v1:<base64>,v1:<base64>" (둘 이상일 수 있음)
//   · 서명 = HMAC-SHA256( "{원문 본문}:{tosspayments-webhook-transmission-time}", 보안 키 )
//   · 전송 시각이 5분 넘게 차이 나면 처리하지 않는 것을 권장
//   · 서명 확인 뒤에도 결제 조회 API 로 금액·상태를 다시 확인할 것을 권장
//   · 10초 안에 200 을 받지 못하면 최대 7회 재전송(1·4·16·64·256·1024·4096분 뒤)
//   · 본문: { eventType, createdAt, data: Payment }. 취소·부분취소도 같은 이벤트(status 로 구분).
//
// 그래서 여기서는 (1) 서명·시각을 확인하고 (2) 우리 주문을 찾고 (3) 토스에 결제를 다시 조회해
// 주문번호·결제키·금액이 우리 기록과 같을 때만 (4) DB 함수에 "조회된 상태"를 넘긴다.
// 웹훅 본문의 status·금액은 반영에 쓰지 않는다 — 위조·순서 역전에 영향받지 않는다.

import { TossApiError, type TossPayment } from "./tossBilling.ts";

export const SIGNATURE_HEADER = "tosspayments-webhook-signature";
export const TIME_HEADER = "tosspayments-webhook-transmission-time";
export const MAX_SKEW_MS = 5 * 60_000;

function b64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** 전송 시각 헤더 → epoch ms. 숫자(초/밀리초)와 ISO 문자열을 모두 받는다. */
export function parseTransmissionTime(v: string): number | null {
  const s = v.trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return s.length >= 13 ? n : n * 1000;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

async function hmacSha256(key: string, msg: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing" | "stale" | "bad_time" | "invalid" };

/** 보안 키 후보(빌링 MID·일반 MID) 중 하나라도 맞으면 통과. */
export async function verifySignature(
  rawBody: string, signatureHeader: string | null, timeHeader: string | null, secrets: string[], now: Date,
): Promise<SignatureCheck> {
  if (!signatureHeader || !timeHeader) return { ok: false, reason: "missing" };
  const t = parseTransmissionTime(timeHeader);
  if (t === null) return { ok: false, reason: "bad_time" };
  if (Math.abs(now.getTime() - t) > MAX_SKEW_MS) return { ok: false, reason: "stale" };

  const given = signatureHeader.split(",")
    .map((p) => p.trim())
    .filter((p) => p.startsWith("v1:"))
    .map((p) => b64ToBytes(p.slice(3)))
    .filter((b): b is Uint8Array => b !== null);
  if (!given.length) return { ok: false, reason: "invalid" };

  for (const secret of secrets.filter(Boolean)) {
    const expected = await hmacSha256(secret, `${rawBody}:${timeHeader}`);
    if (given.some((g) => sameBytes(g, expected))) return { ok: true };
  }
  return { ok: false, reason: "invalid" };
}

/** 테스트용 서명 생성(토스와 같은 규칙). */
export async function signForTest(rawBody: string, timeHeader: string, secret: string): Promise<string> {
  const mac = await hmacSha256(secret, `${rawBody}:${timeHeader}`);
  let bin = "";
  for (const b of mac) bin += String.fromCharCode(b);
  return `v1:${btoa(bin)}`;
}

export type Ledger = "billing" | "seat";

export interface OrderRecord {
  ledger: Ledger;
  order_id: string;
  amount: number;
  payment_key: string | null;
}

export interface WebhookDeps {
  findOrder(orderId: string): Promise<OrderRecord | null>;
  /** ledger 에 맞는 MID 의 시크릿 키로 결제 조회. 키가 없으면 throw. */
  getPayment(ledger: Ledger, paymentKey: string): Promise<TossPayment>;
  apply(ledger: Ledger, p: { orderId: string; paymentKey: string; status: string; total: number; balance: number }): Promise<unknown>;
  /** 설정돼 있으면 조회된 결제의 mId 가 이 값과 같아야 한다 */
  expectedMid?: Partial<Record<Ledger, string>>;
}

export interface WebhookResult {
  /** 200 = 처리 끝(무시 포함, 재전송 불필요) / 500 = 일시 오류(토스가 재전송) */
  httpStatus: 200 | 500;
  result: string;
  detail?: unknown;
}

export async function handlePaymentEvent(rawBody: string, deps: WebhookDeps): Promise<WebhookResult> {
  let body: { eventType?: unknown; data?: { paymentKey?: unknown; orderId?: unknown } } | null;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { httpStatus: 200, result: "ignored_bad_json" };
  }
  if (body?.eventType !== "PAYMENT_STATUS_CHANGED") return { httpStatus: 200, result: "ignored_event_type" };
  const paymentKey = typeof body?.data?.paymentKey === "string" ? body.data.paymentKey : "";
  const orderId = typeof body?.data?.orderId === "string" ? body.data.orderId : "";
  if (!paymentKey || !orderId) return { httpStatus: 200, result: "ignored_no_keys" };

  const order = await deps.findOrder(orderId);
  if (!order) return { httpStatus: 200, result: "ignored_unknown_order" };
  if (order.payment_key && order.payment_key !== paymentKey) return { httpStatus: 200, result: "ignored_payment_key_mismatch" };

  let payment: TossPayment;
  try {
    payment = await deps.getPayment(order.ledger, paymentKey);
  } catch (e) {
    // 4xx(없는 결제키 등)는 재전송해도 같다 → 200. 그 밖(네트워크·5xx·키 미설정)은 재전송 받는다.
    if (e instanceof TossApiError && e.status >= 400 && e.status < 500 && e.status !== 409 && e.status !== 429) {
      return { httpStatus: 200, result: "ignored_lookup_rejected", detail: e.code };
    }
    return { httpStatus: 500, result: "lookup_failed" };
  }

  if (payment.paymentKey !== paymentKey || payment.orderId !== order.order_id) {
    return { httpStatus: 200, result: "ignored_lookup_mismatch" };
  }
  if (payment.totalAmount !== order.amount) return { httpStatus: 200, result: "ignored_amount_mismatch" };
  const mid = deps.expectedMid?.[order.ledger];
  if (mid && payment.mId !== mid) return { httpStatus: 200, result: "ignored_mid_mismatch" };

  const detail = await deps.apply(order.ledger, {
    orderId: order.order_id,
    paymentKey,
    status: payment.status,
    total: payment.totalAmount,
    balance: payment.balanceAmount,
  });
  return { httpStatus: 200, result: "applied", detail };
}
