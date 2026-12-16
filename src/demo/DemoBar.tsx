// 체험 화면 맨 위 얇은 띠 — 실제 화면 위에 "체험 중"임과 응시자·관리자 전환, 도입 문의를 둔다.
import { Eye, LayoutDashboard, Sparkles } from 'lucide-react';

export function DemoBar({ mode }: { mode: 'applicant' | 'admin' }) {
  const tab = (active: boolean) =>
    `flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition ${active ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white'}`;
  return (
    <div className="relative z-50 flex h-11 shrink-0 items-center gap-3 bg-slate-900 px-4 text-white">
      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold"><Sparkles className="h-3.5 w-3.5 text-amber-300" />체험 화면</span>
      <span className="hidden text-[11.5px] text-slate-400 md:inline">실제 서비스와 같은 화면입니다 · 예시 데이터 · 저장되지 않습니다</span>
      <nav className="ml-auto flex items-center gap-1 rounded-full bg-white/10 p-0.5">
        {/* 바깥 주소를 바꿔야 체험 종류가 바뀐다 — 앱 안 링크가 아니라 페이지 이동 */}
        <a href="/demo" className={tab(mode === 'applicant')}><Eye className="h-3.5 w-3.5" />응시자</a>
        <a href="/demo/admin" className={tab(mode === 'admin')}><LayoutDashboard className="h-3.5 w-3.5" />관리자</a>
      </nav>
      <a href="https://ai-hrd.com/#contact" className="hidden rounded-full bg-amber-300 px-3 py-1 text-[12px] font-semibold text-slate-900 hover:bg-amber-200 sm:inline">도입 문의</a>
    </div>
  );
}
