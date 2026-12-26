// 체험 화면 맨 위 얇은 띠 — 실제 화면 위에 "체험 중"임과 응시자·관리자 전환, 도입 문의를 둔다.
import { Eye, LayoutDashboard } from 'lucide-react';

export function DemoBar({ mode }: { mode: 'applicant' | 'admin' }) {
  const tab = (active: boolean) =>
    `flex items-center gap-1.5 rounded-md px-3 py-1 text-[12.5px] font-medium transition ${active ? 'bg-white text-[#171c26]' : 'text-[#bfc4cc] hover:text-white'}`;
  return (
    <div className="relative z-50 flex h-11 print:hidden shrink-0 items-center gap-3 bg-[#090b10] px-5 text-white md:px-[30px]">
      <span className="text-[13px] font-semibold">체험 화면</span>
      <span className="hidden text-[12.5px] text-[#929ba9] md:inline">실제 서비스와 같은 화면입니다 · 예시 데이터 · 저장되지 않습니다</span>
      <nav className="ml-auto flex items-center gap-1 rounded-lg bg-white/10 p-0.5">
        {/* 바깥 주소를 바꿔야 체험 종류가 바뀐다 — 앱 안 링크가 아니라 페이지 이동 */}
        <a href="/demo" className={tab(mode === 'applicant')}><Eye className="h-3.5 w-3.5" />응시자</a>
        <a href="/demo/admin" className={tab(mode === 'admin')}><LayoutDashboard className="h-3.5 w-3.5" />관리자</a>
      </nav>
      <a href="https://ai-hrd.com/#contact" className="hidden rounded-md border border-white/25 px-3 py-1 text-[12.5px] font-medium text-white hover:bg-white/10 sm:inline">도입 문의</a>
    </div>
  );
}
