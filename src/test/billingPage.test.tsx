// 결제 화면 — 서버 상태(구독·해지 예약·사용량·환불·판매 스위치)가 화면에 그대로 보이고,
// 버튼이 올바른 서버 함수를 부르는지 확인한다. Supabase·토스는 모의 객체.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const ORG = 'aaaaaaaa-0000-0000-0000-000000000001';
const state = {
  sub: null as Record<string, unknown> | null,
  payments: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  usage: null as Record<string, unknown> | null,
  salesEnabled: false,
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
};

function chain(rows: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'limit']) c[m] = () => c;
  c.maybeSingle = async () => ({ data: rows, error: null });
  c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res);
  return c;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (t: string) => chain(
      t === 'subscriptions' ? state.sub : t === 'billing_payments' ? state.payments
        : t === 'subscription_events' ? state.events : []),
    rpc: async (fn: string, args: unknown) => {
      state.rpcCalls.push({ fn, args });
      if (fn === 'org_subscription_usage') return { data: state.usage, error: null };
      if (fn === 'org_seat_balance') return { data: 3, error: null };
      return { data: {}, error: null };
    },
    functions: {
      invoke: async (_name: string, opts: { body: { action?: string } }) =>
        opts.body.action === 'status' ? { data: { enabled: state.salesEnabled }, error: null } : { data: null, error: null },
    },
  },
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { email: 'a@a.test' }, activeOrgId: ORG, activeOrg: { orgName: 'A' } }),
}));
vi.mock('@/lib/tossSdk', () => ({
  TOSS_CLIENT_KEY: 'test_ck_billing',
  TOSS_PAYMENT_CLIENT_KEY: 'test_ck_payment',
  openBillingAuth: vi.fn(),
  openPayment: vi.fn(),
}));

import BillingPage from '@/pages/admin/BillingPage';

const future = new Date(Date.now() + 20 * 86400_000).toISOString();
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><BillingPage /></MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  Object.assign(state, { sub: null, payments: [], events: [], usage: null, salesEnabled: false, rpcCalls: [] });
});

describe('결제 화면', () => {
  it('이용 중: 해지 예약 → 서버 함수(_cancel=true) 호출', async () => {
    state.sub = { status: 'active', current_period_end: future, cancel_at_period_end: false, ended_at: null };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }));
    await waitFor(() => expect(state.rpcCalls).toContainEqual({ fn: 'billing_set_cancel_at_period_end', args: { _org_id: ORG, _cancel: true } }));
    expect(await screen.findByText(/해지가 예약되었습니다/)).toBeInTheDocument();
  });

  it('해지 예약됨: 기간 보장 안내 + 해지 예약 취소(_cancel=false)', async () => {
    state.sub = { status: 'active', current_period_end: future, cancel_at_period_end: true, ended_at: null };
    renderPage();
    expect(await screen.findByText('해지 예약됨')).toBeInTheDocument();
    expect(screen.getByText(/이후에는 결제되지 않습니다/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '해지 예약 취소' }));
    await waitFor(() => expect(state.rpcCalls).toContainEqual({ fn: 'billing_set_cancel_at_period_end', args: { _org_id: ORG, _cancel: false } }));
  });

  it('연체: 재시도 안내와 즉시 해지 버튼', async () => {
    state.sub = { status: 'past_due', current_period_end: new Date(Date.now() - 86400_000).toISOString(), cancel_at_period_end: false };
    renderPage();
    expect(await screen.findByText('결제 실패 · 재시도 중')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '지금 해지' })).toBeInTheDocument();
  });

  it('Pro 사용량(포함 10명·초과)과 환불 내역·구독 이력 표시', async () => {
    state.sub = { status: 'active', current_period_end: future, cancel_at_period_end: false };
    state.usage = { included: 10, used: 12, overage: 2, period_end: future };
    state.payments = [{ id: 'p1', order_name: 'Pro', amount: 319000, status: 'PARTIAL_CANCELED', canceled_amount: 100000, card_number: null, approved_at: null, created_at: new Date().toISOString(), failure_message: null }];
    state.events = [{ id: 'e1', kind: 'renewed', created_at: new Date().toISOString(), detail: {} }];
    renderPage();
    expect(await screen.findByText(/포함 10명/)).toBeInTheDocument();
    expect(screen.getByText(/자동 결제되지 않으며/)).toBeInTheDocument();
    expect(await screen.findByText('부분 환불')).toBeInTheDocument();
    expect(screen.getByText(/환불 100,000원/)).toBeInTheDocument();
    expect(await screen.findByText('자동 결제')).toBeInTheDocument();
  });

  it('응시권: 서버 판매 스위치가 닫혀 있으면 결제 버튼 비활성 + 안내', async () => {
    state.salesEnabled = false;
    renderPage();
    expect(await screen.findByText(/응시권 온라인 결제는 준비 중입니다/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(screen.getByRole('button', { name: '275,000원 결제하기' })).toBeDisabled();
  });

  it('응시권: 판매 스위치가 열려 있고 약관 동의하면 버튼 활성', async () => {
    state.salesEnabled = true;
    renderPage();
    const btn = await screen.findByRole('button', { name: '275,000원 결제하기' });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(screen.queryByText(/응시권 온라인 결제는 준비 중입니다/)).toBeNull();
  });
});
