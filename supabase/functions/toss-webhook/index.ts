// 토스 웹훅 수신 — HTTP 껍데기. 로직은 _shared/tossWebhook.ts 와 DB 함수(0048).
//
// 토스가 직접 부르므로 Supabase JWT 검사를 끈다(config.toml verify_jwt = false).
// 대신 (1) 토스 서명(HMAC-SHA256, 보안 키) (2) 전송 시각 5분 이내 (3) 결제 조회 API 재확인을 모두 통과해야 반영한다.
//
// 시크릿(Supabase Edge Function Secrets)
//   TOSS_WEBHOOK_SECRET          빌링 MID 의 보안 키
//   TOSS_PAYMENT_WEBHOOK_SECRET  일반결제 MID 의 보안 키(응시권 판매를 켤 때)
//   TOSS_BILLING_MID / TOSS_PAYMENT_MID (선택) 조회된 결제의 mId 대조
// 보안 키가 하나도 없으면 503 → 토스가 재전송한다(최대 7회, 약 3일 19시간). 그동안 설정하면 유실되지 않는다.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.99.1";
import { getPayment } from "../_shared/tossBilling.ts";
import { handlePaymentEvent, verifySignature, SIGNATURE_HEADER, TIME_HEADER, type Ledger } from "../_shared/tossWebhook.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim();

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const secrets = [env("TOSS_WEBHOOK_SECRET"), env("TOSS_PAYMENT_WEBHOOK_SECRET")].filter(Boolean);
  if (!secrets.length) return json({ error: "webhook not configured" }, 503);

  const raw = await req.text();
  const sig = await verifySignature(raw, req.headers.get(SIGNATURE_HEADER), req.headers.get(TIME_HEADER), secrets, new Date());
  if (!sig.ok) {
    console.warn("[toss-webhook] signature rejected:", sig.reason);
    return json({ error: "invalid signature" }, 401);
  }

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const keyFor = (ledger: Ledger) => ledger === "billing" ? env("TOSS_SECRET_KEY") : env("TOSS_PAYMENT_SECRET_KEY");

  try {
    const r = await handlePaymentEvent(raw, {
      findOrder: async (orderId) => {
        const { data: bp, error: e1 } = await service.from("billing_payments")
          .select("order_id, amount, payment_key").eq("order_id", orderId).maybeSingle();
        if (e1) throw e1;
        if (bp) return { ledger: "billing", ...bp };
        const { data: so, error: e2 } = await service.from("seat_orders")
          .select("order_id, amount, payment_key").eq("order_id", orderId).maybeSingle();
        if (e2) throw e2;
        return so ? { ledger: "seat", ...so } : null;
      },
      getPayment: (ledger, paymentKey) => {
        const key = keyFor(ledger);   // 응시권은 일반 MID 키만 — 빌링 키로 대체하지 않는다
        if (!key) throw new Error(`no secret key for ${ledger}`);
        return getPayment(fetch, key, paymentKey);
      },
      apply: async (ledger, p) => {
        const { data, error } = await service.rpc(
          ledger === "billing" ? "billing_apply_payment_status" : "seat_apply_payment_status",
          { _order_id: p.orderId, _payment_key: p.paymentKey, _status: p.status, _total: p.total, _balance: p.balance },
        );
        if (error) throw error;
        return data;
      },
      expectedMid: { billing: env("TOSS_BILLING_MID") || undefined, seat: env("TOSS_PAYMENT_MID") || undefined },
    });
    console.log("[toss-webhook]", r.result, JSON.stringify(r.detail ?? null));
    return json({ result: r.result }, r.httpStatus);
  } catch (e) {
    console.error("[toss-webhook]", e);
    return json({ error: "temporary failure" }, 500);   // 토스가 재전송한다
  }
});
