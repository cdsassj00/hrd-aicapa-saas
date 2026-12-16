// 결제 화면 표시 규칙 — 순수 함수(테스트 대상). 서버(0048)의 상태값과 1:1로 맞춘다.

export interface SubscriptionView {
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  ended_at?: string | null;
}

export type SubscriptionState =
  | { kind: 'none' }
  | { kind: 'active'; until: Date }
  | { kind: 'cancel_scheduled'; until: Date }   // 결제한 기간은 이용, 이후 청구 없음
  | { kind: 'past_due' }                         // 재결제 실패 — 재시도 중
  | { kind: 'ended' };

export function subscriptionState(sub: SubscriptionView | null | undefined, now = new Date()): SubscriptionState {
  if (!sub) return { kind: 'none' };
  const end = sub.current_period_end ? new Date(sub.current_period_end) : null;
  if (sub.status === 'past_due') return { kind: 'past_due' };
  if (sub.status === 'active' && end && end > now) {
    return sub.cancel_at_period_end ? { kind: 'cancel_scheduled', until: end } : { kind: 'active', until: end };
  }
  if (sub.status === 'canceled' || (end && end <= now)) return { kind: 'ended' };
  return { kind: 'none' };
}

const PAYMENT_LABEL: Record<string, string> = {
  PENDING: '처리 중', DONE: '완료', FAILED: '실패', CANCELED: '환불(전액)', PARTIAL_CANCELED: '부분 환불',
};
export const paymentLabel = (status: string) => PAYMENT_LABEL[status] ?? status;

const EVENT_LABEL: Record<string, string> = {
  cancel_scheduled: '해지 예약', cancel_revoked: '해지 예약 취소', canceled: '해지', ended: '구독 종료',
  renewed: '자동 결제', renewal_failed: '자동 결제 실패', renewal_exhausted: '자동 결제 중단(3회 실패)',
  refunded: '환불(전액)', partially_refunded: '부분 환불',
};
export const eventLabel = (kind: string) => EVENT_LABEL[kind] ?? kind;

/** 응시권 결제창 클라이언트 키. 일반결제 MID 전용 키만 쓴다 — 없거나 빌링 키와 같으면 '' (결제 불가). */
export function resolveSeatClientKey(paymentKey: string | undefined, billingKey: string | undefined): string {
  const k = (paymentKey ?? '').trim();
  if (!k) return '';
  if (k === (billingKey ?? '').trim()) return '';
  return k;
}
