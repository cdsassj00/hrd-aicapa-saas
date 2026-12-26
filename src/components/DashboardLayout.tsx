import type { CSSProperties } from 'react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/AppSidebar';
import { TopBar } from '@/components/TopBar';
import { Outlet, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { FullscreenLoader } from '@/components/FullscreenLoader';
import { LEGAL } from '@/lib/brand';

export function DashboardLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();

  // Feature 7: Hide sidebar and topbar during exam & waiting room
  const isInExam = location.pathname.startsWith('/applicant/exam/') || location.pathname.startsWith('/applicant/waiting-room/');

  if (loading) return <FullscreenLoader message="로딩 중..." />;

  if (!user) {
    const redirect = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?redirect=${encodeURIComponent(redirect)}`} replace />;
  }

  // 응시자 리포트는 인쇄(PDF 저장)용이라 사이드바 없이 종이 폭으로 렌더링
  const isReport = location.pathname.startsWith('/admin/report/');
  if (isReport) return <Outlet />;

  if (isInExam) {
    return (
      <div className="min-h-screen flex flex-col w-full">
        <main className="flex-1 overflow-auto bg-muted p-6">
          <Outlet />
        </main>
      </div>
    );
  }

  return (
    // 머리띠가 화면 전체 폭으로 위에 있고, 그 아래 왼쪽 메뉴 · 오른쪽 본문.
    <SidebarProvider style={{ '--sidebar-width': '13.25rem' } as CSSProperties}>
      <div className="flex min-h-svh w-full flex-col">
        <TopBar />
        <div className="flex w-full flex-1">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="app-main flex-1 overflow-auto px-6 py-8 md:px-10">
            <div className="mx-auto w-full max-w-[1180px]">
              <Outlet />
            </div>
          </main>
          <footer className="border-t px-6 py-3 text-center">
            <span className="text-[11.5px] text-muted-foreground">
              {LEGAL.privacyUrl && (
                <>
                  <a href={LEGAL.privacyUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">개인정보처리방침</a>
                  {' · '}
                </>
              )}
              {LEGAL.termsUrl && (
                <>
                  <a href={LEGAL.termsUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">이용약관</a>
                  {' · '}
                </>
              )}
              Made by{' '}
              <a href={LEGAL.operatorUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">{LEGAL.operator}</a>
              {' · '}© {new Date().getFullYear()}
            </span>
          </footer>
        </div>
        </div>
      </div>
    </SidebarProvider>
  );
}
