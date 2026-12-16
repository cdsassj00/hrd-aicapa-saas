// 플랫폼 화면 — 대행 운영 버튼이 올바른 서버 함수를 부르고, 운영 화면(해당 조직)으로 이동하는지.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const calls: Array<{ fn: string; args: unknown }> = [];
const auth = {
  memberships: [{ orgId: 'org-mine', orgName: '내가 운영 중', orgSlug: 'm', orgStatus: 'active', role: 'org_admin' }],
  refreshMemberships: vi.fn(async () => {}),
  switchOrg: vi.fn(),
};

function chain(rows: unknown) {
  const c: Record<string, unknown> = {};
  c.select = () => c;
  c.order = async () => ({ data: rows, error: null });
  return c;
}
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (t: string) => chain(t === 'organizations'
      ? [
        { id: 'org-mine', name: '내가 운영 중', slug: 'm', status: 'active', created_at: '2026-12-01', operation_mode: 'managed' },
        { id: 'org-cust', name: '고객사', slug: 'c', status: 'active', created_at: '2026-12-01', operation_mode: 'self' },
      ]
      : [{ id: 'inq-1', company: '청주대학교', contact_name: '담당', email: 'x@cju.test', phone: null, inquiry_type: '도입 문의',
          headcount: '60', timeframe: null, source: null, message: null, status: '신규', created_at: '2026-12-16', org_id: null }]),
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      if (fn === 'platform_set_operator') return { data: (args as { _join: boolean })._join ? 'joined' : 'left', error: null };
      return { data: { id: 'org-new', name: '청주대학교' }, error: null };
    },
  },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const toastApi = { toast: vi.fn() };
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toastApi }));

import PlatformDashboard from '@/pages/platform/PlatformDashboard';

const renderPage = () => render(
  <MemoryRouter initialEntries={['/platform']}>
    <Routes>
      <Route path="/platform" element={<PlatformDashboard />} />
      <Route path="/admin" element={<div>관리자 화면</div>} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  calls.length = 0;
  auth.refreshMemberships.mockClear();
  auth.switchOrg.mockClear();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('대행 운영', () => {
  it('대행 운영 조직 만들기 → 생성 RPC → 그 조직 운영 화면으로 이동', async () => {
    vi.spyOn(window, 'prompt').mockReturnValueOnce('한빛상사').mockReturnValueOnce('12월 계약');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /대행 운영 조직 만들기/ }));
    await waitFor(() => expect(calls).toContainEqual({ fn: 'platform_create_managed_org', args: { _name: '한빛상사', _note: '12월 계약' } }));
    await waitFor(() => expect(auth.switchOrg).toHaveBeenCalledWith('org-new'));
    expect(auth.refreshMemberships).toHaveBeenCalled();
    expect(await screen.findByText('관리자 화면')).toBeInTheDocument();
  });

  it('도입 문의 대행 승인 → approve_inquiry_managed', async () => {
    vi.spyOn(window, 'prompt').mockReturnValueOnce('청주대학교');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '대행 승인' }));
    await waitFor(() => expect(calls).toContainEqual({ fn: 'approve_inquiry_managed', args: { _inquiry_id: 'inq-1', _org_name: '청주대학교' } }));
    await waitFor(() => expect(auth.switchOrg).toHaveBeenCalledWith('org-new'));
  });

  it('조직 탭: 내가 관리자인 조직은 운영 화면·해제, 아닌 조직은 운영자로 참여', async () => {
    renderPage();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /조직/ }));
    fireEvent.click(screen.getByRole('tab', { name: /조직/ }));
    const mine = (await screen.findByText('내가 운영 중')).closest('tr')!;
    const cust = screen.getByText('고객사').closest('tr')!;
    expect(within(mine).getByText('대행')).toBeInTheDocument();
    expect(within(mine).getByRole('button', { name: /운영 화면/ })).toBeInTheDocument();
    expect(within(cust).queryByRole('button', { name: /운영 화면/ })).toBeNull();

    fireEvent.click(within(cust).getByRole('button', { name: /운영자로 참여/ }));
    await waitFor(() => expect(calls).toContainEqual({ fn: 'platform_set_operator', args: { _org_id: 'org-cust', _join: true, _note: null } }));
    await waitFor(() => expect(auth.switchOrg).toHaveBeenCalledWith('org-cust'));
  });

  it('해제는 확인 후 platform_set_operator(_join=false)', async () => {
    renderPage();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /조직/ }));
    fireEvent.click(screen.getByRole('tab', { name: /조직/ }));
    const mine = (await screen.findByText('내가 운영 중')).closest('tr')!;
    fireEvent.click(within(mine).getByRole('button', { name: /해제/ }));
    await waitFor(() => expect(calls).toContainEqual({ fn: 'platform_set_operator', args: { _org_id: 'org-mine', _join: false, _note: null } }));
    expect(window.confirm).toHaveBeenCalled();
    expect(auth.switchOrg).not.toHaveBeenCalled();
  });
});
