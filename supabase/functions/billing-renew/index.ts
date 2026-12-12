// Pro 월 구독 자동 재결제 실행기 — HTTP 껍데기. 로직은 _shared/billingRenewal.ts 와 DB 함수(0048).
//
// 스케줄러(예: pg_cron + pg_net)가 부른다. 운영 스케줄은 아직 켜지 않았다 — docs/BILLING_OPERATIONS.md.
// 호출 조건: 헤더 x-cron-secret 이 BILLING_CRON_SECRET 과 같아야 한다.
//   BILLING_CRON_SECRET 이 설정돼 있지 않으면 항상 503 — 배포만으로는 아무것도 청구되지 않는다.
// 본문(선택): { "dryRun": true, "limit": 20 }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.99.1";
import { runRenewals, safeEqual, type RenewalStore } from "../_shared/billingRenewal.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// 자동결제 승인은 최대 60초가 걸릴 수 있다(토스 문서). 그보다 길면 끊고 "애매함"으로 둔다.
const timeoutFetch = (input: string, init: RequestInit) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(65_000) });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const cronSecret = Deno.env.get("BILLING_CRON_SECRET") ?? "";
  if (!cronSecret) return json({ error: "자동 재결제가 아직 켜지지 않았습니다." }, 503);
  if (!safeEqual(req.headers.get("x-cron-secret") ?? "", cronSecret)) return json({ error: "forbidden" }, 403);

  const secretKey = Deno.env.get("TOSS_SECRET_KEY");
  if (!secretKey) return json({ error: "결제 설정이 아직 완료되지 않았습니다." }, 503);

  const b = await req.json().catch(() => ({}));
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await service.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
  const store: RenewalStore = {
    listDue: async (now, limit) => ((await rpc("billing_due_subscriptions", { _now: now.toISOString(), _limit: limit })) ?? []) as string[],
    claim: async (id, now) => await rpc("billing_claim_renewal", { _subscription_id: id, _now: now.toISOString() }),
    finalize: (f) => rpc("billing_finalize_renewal", {
      _order_id: f.orderId, _ok: f.ok, _payment_key: f.paymentKey ?? null, _approved_at: f.approvedAt ?? null,
      _failure_code: f.failureCode ?? null, _failure_message: f.failureMessage ?? null,
    }),
  };

  try {
    const outcomes = await runRenewals({
      store, fetchFn: timeoutFetch, secretKey,
      dryRun: b?.dryRun === true, limit: Math.min(Math.max(Number(b?.limit) || 20, 1), 50),
    });
    console.log("[billing-renew]", JSON.stringify(outcomes));
    return json({ ok: true, outcomes });
  } catch (e) {
    console.error("[billing-renew]", e);
    return json({ error: "처리 중 오류가 발생했습니다." }, 500);
  }
});
