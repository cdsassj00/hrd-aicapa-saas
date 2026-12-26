// 공개 체험 앱 — 실제 제품 화면(productRoutes)을 가짜 사용자·가짜 데이터로 그대로 띄운다.
//
// 체험 화면을 따로 그리면 실제 화면과 늘 어긋났다. 이제 화면 코드는 하나이고, 다른 것은
//   1) 데이터: 메모리 안 가짜 백엔드(fakeSupabase) — 운영 DB 에 아무것도 쓰지 않는다
//   2) 로그인: 고정된 체험 사용자(StaticAuthProvider)
//   3) 감독 장치: 카메라·녹화·부정행위 차단을 켜지 않는다(DemoModeContext 로 ExamPage 가 판단)
// 뿐이다. 주소는 바깥 주소(/demo, /demo/admin)를 유지하고 안쪽은 MemoryRouter 로 돈다.
import { useEffect, useMemo } from 'react';
import { MemoryRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { supabase } from '@/integrations/supabase/client';
import { StaticAuthProvider, type AuthContextType } from '@/contexts/AuthContext';
import { installFake } from './fakeSupabase';
import { demoBackend, ORG_ID, APPLICANT_SESSION, APPLICANT_USER, ADMIN_USER } from './seed';
import { DemoModeContext } from './DemoMode';
import { DemoBar } from './DemoBar';
import { productRoutes } from '@/App';

// 랜딩의 제품 미리보기 칸 안에서 열릴 때(?embed=1)는 체험 띠를 빼고, ?open=agent 면 작업형 문항의 작업 공간까지 열어 둔다.
const query = new URLSearchParams(window.location.search);
const embedded = query.has('embed');

/** 사람이 누르는 순서 그대로 눌러 첫 화면을 맞춘 뒤, 바깥 페이지에 준비됐다고 알린다 */
function EmbedStarter() {
  useEffect(() => {
    const steps = query.get('open') === 'agent' ? ['button[aria-label^="문항 4"]', '작업 공간 열기'] : [];
    let tries = 0;
    const find = (s: string) => s.startsWith('button')
      ? document.querySelector<HTMLButtonElement>(s)
      : [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === s);
    const timer = window.setInterval(() => {
      const button = steps.length ? find(steps[0]) : null;
      if (button) { button.click(); steps.shift(); }
      const drawn = document.querySelector('.demo-shell h1, .demo-shell h2');
      if ((steps.length === 0 && drawn && !button) || ++tries > 80) {
        window.clearInterval(timer);
        window.parent.postMessage({ type: 'aihrd-demo-ready' }, window.location.origin);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}

const mode: 'applicant' | 'admin' = window.location.pathname.startsWith('/demo/admin') ? 'admin' : 'applicant';

// 화면이 그려지기 전에 끼워 넣는다(첫 요청부터 가짜 백엔드로 가게)
const realFunctions = (supabase as unknown as { functions: { invoke: (n: string, o: unknown) => Promise<unknown> } }).functions;
const realInvoke = (name: string, o: unknown) => realFunctions.invoke(name, o);
const backend = demoBackend(mode, realInvoke as (n: string, o: unknown) => Promise<{ data: unknown; error: unknown }>);
installFake(supabase, backend);

const queryClient = new QueryClient();

export default function DemoApp() {
  const auth = useMemo<AuthContextType>(() => {
    const u = mode === 'admin' ? ADMIN_USER : APPLICANT_USER;
    const role = mode === 'admin' ? 'org_admin' : 'applicant';
    const membership = { orgId: ORG_ID, orgName: '(체험) 한빛대학교', orgSlug: 'demo', orgStatus: 'active', role };
    const noop = async () => ({ error: null });
    return {
      user: { id: u.id, email: u.email, name: u.name },
      role, roles: [role], memberships: [membership], activeOrgId: ORG_ID, activeOrg: membership,
      needsOnboarding: false, isPlatformAdmin: false, loading: false,
      signIn: noop, signUp: noop, signOut: async () => { window.location.href = '/'; },
      switchOrg: () => {}, refreshMemberships: async () => {},
    } as unknown as AuthContextType;
  }, []);

  // /demo/admin/grading 처럼 안쪽 화면을 바로 열 수 있다(소개 자료·화면 촬영에서 같은 상태를 다시 여는 주소).
  const inner = window.location.pathname.replace(/^\/demo/, '');
  const home = mode === 'admin' ? '/admin' : `/applicant/exam/${APPLICANT_SESSION}`;
  const start = inner.length > 1 ? inner + window.location.search : home;
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <StaticAuthProvider value={auth}>
          <DemoModeContext.Provider value={mode}>
            <Toaster />
            <Sonner />
            {/* 실제 화면은 화면 전체(100vh·고정 사이드바)를 기준으로 짜여 있다. 체험 띠만큼 줄인 상자 안에
                가둬 두려고 transform 으로 고정 위치의 기준을 이 상자로 바꾸고, 높이 단위를 상자에 맞춘다. */}
            <style>{`.demo-shell .h-svh{height:100%!important}.demo-shell .min-h-svh,.demo-shell .min-h-screen{min-height:100%!important}`}</style>
            <div className="flex h-screen flex-col overflow-hidden print:block print:h-auto print:overflow-visible">
              {embedded ? <EmbedStarter /> : <DemoBar mode={mode} />}
              <div className="demo-shell relative min-h-0 flex-1 overflow-auto [transform:translateZ(0)] print:overflow-visible print:transform-none">
                <MemoryRouter initialEntries={[start]}>
                  <Routes>
                    {productRoutes}
                    <Route path="*" element={<Navigate to={home} replace />} />
                  </Routes>
                </MemoryRouter>
              </div>
            </div>
          </DemoModeContext.Provider>
        </StaticAuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
