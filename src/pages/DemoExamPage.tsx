import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Sparkles, FileText, Lock, Paperclip, Clock, CheckCircle2, Circle, MessageSquare, X,
  PanelLeftClose, PanelLeftOpen, VideoOff,
} from 'lucide-react';
import { DemoSwitch } from '@/components/demo/DemoSwitch';
import { BrandMark } from '@/components/BrandMark';
import { PRODUCT_NAME } from '@/lib/brand';
import { supabase } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';
import AgentChatView, { type ChatMsg, type WorkFile } from '@/components/exam/AgentChatView';
import SubmitPickerView from '@/components/exam/SubmitPickerView';
import { ArtifactPreviewDialog, downloadBytes, usePreview } from '@/components/exam/ArtifactPreview';

/**
 * 공개 응시자 화면 미리보기 (/demo)
 * 로그인·승인 없이 "응시자가 보는 시험 화면"을 체험. 채점·저장 없음.
 *
 * 실제 응시 화면(ExamPage)과 같은 부품을 쓴다 — AI 작업 공간(AgentChatView)과
 * [제출] 칸(SubmitPickerView). 다른 것은 연결되는 서버뿐이다:
 *   실제: exam-agent + E2B 샌드박스 / 체험: demo-chat(3턴, 서버가 턴·IP 상한 강제)
 * 배치도 실제와 같다: 왼쪽 진행 목록 + 감독 카메라 자리, 가운데 과제 + 제출, 오른쪽 AI 작업 공간(폭 조절).
 */

const MAX_TURNS = 3;
const W = '/home/user/work';

const GREETING: ChatMsg = {
  role: 'assistant',
  text:
    '작업 공간이 열렸습니다. 무엇을 할지 말씀해 주시면 실행합니다.\n' +
    '과제 자료 1개가 작업 폴더에 준비되어 있습니다.\n' +
    '만든 결과물은 문항 아래 [제출] 칸에서 골라 제출합니다. (체험은 3턴까지)',
};

const SUGGESTIONS = [
  '완료 주문만 카테고리별 매출과 평균 배송일 구해줘',
  '데이터에 어떤 정제가 필요한지 먼저 알려줘',
  '재구매 고객 비율은 어떤 기준으로 계산하면 좋을까?',
];

// 체험용 작업 폴더. 과제 자료는 처음부터, 결과물은 AI 가 한 번 답한 뒤 생긴다(실제와 같은 흐름).
const TASK_FILE: WorkFile = { path: `${W}/orders_2026Q2.csv`, name: 'orders_2026Q2.csv', bytes: 24576, isDir: false, task_material: true };
const OUTPUTS: { file: WorkFile; body: string }[] = [
  {
    file: { path: `${W}/category_stats.csv`, name: 'category_stats.csv', bytes: 2150, isDir: false },
    body: 'category,orders,revenue,avg_ship_days\n생활가전,64,18420000,2.1\n패션,71,9870000,3.4\n식품,58,6230000,1.6\n뷰티,46,5110000,2.8\n도서,32,1290000,2.3\n',
  },
  {
    file: { path: `${W}/summary.md`, name: 'summary.md', bytes: 1430, isDir: false },
    body: '# 2분기 주문 분석 요약 (체험 예시)\n\n- 대상: status = 완료 271건 (결측 4건 제외)\n- 매출 1위: 생활가전 18,420,000원\n- 가장 빠른 배송: 식품 평균 1.6일\n- 재구매 고객 비율: 34.7% (customer_id 기준 2회 이상)\n',
  },
];

const CHAT_MIN = 360;
const CHAT_MAX = 760;

export default function DemoExamPage() {
  const [navOpen, setNavOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false); // 좁은 화면 전용 채팅 시트
  const preview = usePreview();

  // 오른쪽 AI 작업 공간 폭 — 경계선 드래그로 조절(실제 응시와 같은 범위)
  const [chatW, setChatW] = useState(460);
  const dragRef = useRef<{ sx: number; sw: number } | null>(null);
  const onResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = { sx: e.clientX, sw: chatW };
    const move = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const w = dragRef.current.sw + (dragRef.current.sx - ev.clientX);
      setChatW(Math.min(Math.max(w, CHAT_MIN), CHAT_MAX));
    };
    const up = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // 실제 3턴 대화 — 공개 엔드포인트(demo-chat)가 서버에서도 턴/IP 상한을 강제한다.
  const [msgs, setMsgs] = useState<ChatMsg[]>([GREETING]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatErr, setChatErr] = useState('');
  const turnsUsed = msgs.filter((m) => m.role === 'user').length;
  const turnsLeft = Math.max(0, MAX_TURNS - turnsUsed);
  const [made, setMade] = useState(false); // AI 가 한 번 답하면 결과물이 작업 폴더에 생긴다

  const files: WorkFile[] = useMemo(() => [TASK_FILE, ...(made ? OUTPUTS.map((o) => o.file) : [])], [made]);
  const [submitted, setSubmitted] = useState<string[]>([]);
  const [memo, setMemo] = useState('');

  const sendMsg = async () => {
    const text = input.trim();
    if (!text || sending || turnsLeft === 0) return;
    const next = [...msgs, { role: 'user' as const, text }];
    setMsgs(next);
    setInput('');
    setChatErr('');
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('demo-chat', {
        // 첫 인사는 서버 턴 계산에서 빼고 보낸다
        body: { messages: next.slice(1).map((m) => ({ role: m.role, content: m.text })) },
      });
      const res = (data ?? {}) as { reply?: string; error?: string };
      if (error || res.error || !res.reply) {
        setChatErr(res.error || '지금은 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
        return;
      }
      setMsgs((cur) => [...cur, { role: 'assistant', text: res.reply as string }]);
      setMade(true);
    } catch {
      setChatErr('네트워크 오류가 발생했습니다.');
    } finally {
      setSending(false);
    }
  };

  const sourceOf = (path: string) => {
    const out = OUTPUTS.find((o) => o.file.path === path);
    const body = out ? out.body : 'order_id,customer_id,category,amount,status,ship_days\nO-0001,C-1042,생활가전,"₩289,000",완료,2\nO-0002,C-0877,패션,"₩54,000",완료,4\nO-0003,C-1042,식품,"₩23,500",,1\n… (체험 — 320행 중 일부)\n';
    return { name: path.split('/').pop() || path, bytes: new TextEncoder().encode(body) };
  };
  const openPreview = (path: string) => preview.open(sourceOf(path));

  // 진행 단계 — 실제 응시의 "문항 목록 + 작성 체크" 자리. 체험에선 과업 단계로 보여준다.
  const progress = [
    { label: '과제 확인', done: true },
    { label: 'AI에게 지시', done: turnsUsed > 0 },
    { label: '결과물 만들기', done: made },
    { label: '[제출] 칸에서 고르기', done: submitted.length > 0 },
  ];
  const doneCount = progress.filter((p) => p.done).length;
  const pct = Math.round((doneCount / progress.length) * 100);

  const chat = (
    <AgentChatView
      status={`체험 · 남은 대화 ${turnsLeft}회`}
      connected
      msgs={msgs}
      busy={sending}
      busyText="작업 중…"
      suggestions={SUGGESTIONS}
      showSuggestions={turnsUsed === 0}
      errorText={chatErr || (turnsLeft === 0 ? '체험 대화 3턴을 모두 썼습니다. 실제 응시에서는 제한 없이 대화합니다.' : undefined)}
      files={files}
      onPreview={openPreview}
      onDownload={(path) => downloadBytes(sourceOf(path))}
      input={input}
      onInputChange={setInput}
      onSend={() => void sendMsg()}
      inputDisabled={sending || turnsLeft === 0}
      placeholder={turnsLeft === 0 ? '체험 대화를 모두 썼습니다' : 'AI에게 지시할 내용을 입력하세요'}
      footnote="Enter 보내기 · Shift+Enter 줄바꿈 · 실제 응시에서는 대화와 실행 과정이 모두 기록되어 채점에 반영됩니다"
    />
  );

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-foreground">
      <ArtifactPreviewDialog source={preview.source} onClose={preview.close} allowDownload />
      {/* 상단 바 */}
      <header className="z-20 flex h-14 shrink-0 items-center gap-3 border-b bg-white px-4">
        <a href="/landing.html" className="flex shrink-0 items-center gap-2" aria-label={`${PRODUCT_NAME} 소개`}>
          <BrandMark size={24} />
          <span className="text-[15px] font-semibold tracking-[-0.02em]">{PRODUCT_NAME}</span>
        </a>
        <Badge variant="secondary" className="hidden gap-1 whitespace-nowrap text-[11px] sm:inline-flex">
          <Sparkles className="h-3 w-3" /> 응시자 화면 미리보기
        </Badge>
        <div className="hidden md:block"><DemoSwitch current="applicant" /></div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[12.5px] font-medium tabular-nums text-slate-700 sm:flex">
            <Clock className="h-3.5 w-3.5 text-slate-500" /> 남은 시간 52:10
          </span>
          <a href="/landing.html#inquiry">
            <Button variant="outline" size="sm" className="text-[13px] font-medium">도입 문의</Button>
          </a>
          <Link to="/login?tab=signup">
            <Button size="sm" className="text-[13px] font-medium">회원가입</Button>
          </Link>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* 왼쪽 — 진행 단계 */}
        <aside
          className={cn(
            'hidden shrink-0 flex-col border-r bg-white transition-[width] duration-200 md:flex',
            navOpen ? 'w-60' : 'w-12',
          )}
        >
          <div className="flex h-12 items-center justify-between px-3">
            {navOpen && <span className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">진행 단계</span>}
            <button
              onClick={() => setNavOpen((v) => !v)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label={navOpen ? '진행 단계 접기' : '진행 단계 펼치기'}
            >
              {navOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
            </button>
          </div>
          {navOpen && (
            <nav className="flex-1 space-y-0.5 px-2">
              <div className="px-2 pb-2 text-[13px] font-medium text-slate-800">문항 1 · 데이터 분석</div>
              {progress.map((p, i) => {
                const current = !p.done && progress.slice(0, i).every((x) => x.done);
                return (
                  <div
                    key={p.label}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg px-2 py-2 text-[13px]',
                      current ? 'bg-indigo-50 font-medium text-indigo-700' : p.done ? 'text-slate-700' : 'text-slate-400',
                    )}
                  >
                    {p.done
                      ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                      : <Circle className={cn('h-4 w-4 shrink-0', current ? 'text-indigo-500' : 'text-slate-300')} />}
                    {p.label}
                  </div>
                );
              })}
            </nav>
          )}
          {/* 실제 응시와 같은 자리 — 감독 카메라. 체험에서는 켜지 않는다. */}
          {navOpen && (
            <div className="mt-auto border-t p-2.5">
              <div className="flex aspect-video flex-col items-center justify-center gap-1 rounded-md border bg-slate-100 text-slate-400">
                <VideoOff className="h-5 w-5" />
                <span className="text-[10.5px]">감독 카메라 · 체험에서는 꺼짐</span>
              </div>
              <p className="mt-1.5 px-0.5 text-[10.5px] leading-snug text-slate-500">실제 응시에서는 웹캠·화면공유가 켜집니다.</p>
            </div>
          )}
        </aside>

        {/* 가운데 — 과제 · 제출 (실제 응시와 같은 순서) */}
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-5 py-6">
            <div className="mb-4 md:hidden"><DemoSwitch current="applicant" /></div>
            <div className="mb-4">
              <div className="text-[12px] font-medium text-indigo-600">문항 1 / 1</div>
              <h1 className="mt-0.5 text-[20px] font-semibold tracking-tight text-slate-900">AI 활용 역량평가 — 체험 문항</h1>
              <p className="mt-1 text-[13px] text-slate-500">
                오른쪽 <b className="text-slate-700">AI 작업 공간</b>에서 과제 자료를 분석시키고, 만든 결과물을 아래 [제출] 칸에서 골라 제출합니다. (예시: 민간 · 데이터 분석)
              </p>
            </div>

            {/* 과제 */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                <FileText className="h-4 w-4 text-indigo-500" />
                <span className="text-[13.5px] font-semibold text-slate-900">과제</span>
                <span className="ml-auto flex gap-1">
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-medium text-indigo-700">민간</span>
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-medium text-indigo-700">데이터 분석</span>
                </span>
              </div>
              <div className="p-5">
                <p className="text-[13.5px] leading-relaxed text-slate-700">
                  당신은 이커머스 회사의 담당자입니다. 첨부된 <b className="text-slate-900">2분기 주문 데이터(320행)</b>는 통화기호·결측이 섞여
                  있어 그대로는 계산할 수 없습니다. AI에게 데이터를 <b className="text-slate-900">정제·집계</b>시켜 아래 3가지를 산출하고,
                  <b className="text-slate-900"> 집계표(.csv)와 요약 리포트(.md)</b>를 만들어 제출하세요.
                  <span className="mt-1 block text-[12.5px] text-slate-500">
                    (파이썬을 몰라도 됩니다. AI에게 무엇을·왜 시키는지가 평가 대상입니다.)
                  </span>
                </p>

                <ol className="mt-4 space-y-2">
                  {[
                    '‘완료’ 주문만 대상으로 카테고리별 매출 합계 · 평균 배송일',
                    '매출 1위 카테고리와 가장 빠른 배송 카테고리',
                    '재구매(2회 이상) 고객 비율 — 산출 기준을 리포트에 명시',
                  ].map((t, i) => (
                    <li key={i} className="flex gap-2.5 rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500 text-[11px] font-bold text-white">{i + 1}</span>
                      <span>{t}</span>
                    </li>
                  ))}
                </ol>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12.5px]">
                    <Paperclip className="h-3.5 w-3.5 text-indigo-500" />
                    <span className="font-medium text-slate-800">orders_2026Q2.csv</span>
                    <span className="text-slate-400">· 320행 · 24 KB</span>
                  </div>
                  <span className="text-[12px] text-slate-400">과제 자료 — 오른쪽 AI 작업 공간의 작업 폴더에 들어 있습니다</span>
                </div>
              </div>
            </section>

            {/* 제출 — 실제 응시와 같은 부품 */}
            <section className="mt-5 space-y-3 border-t-2 border-primary/30 pt-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-bold text-slate-900">📤 제출</h3>
                <span className="text-[11.5px] text-slate-500">만든 결과물을 고르고, 필요하면 메모를 남기세요</span>
              </div>
              <SubmitPickerView
                files={files}
                submitted={submitted}
                busyPath={null}
                onToggle={(path, on) => setSubmitted((cur) => (on ? [...new Set([...cur, path])] : cur.filter((x) => x !== path)))}
              />
              <Textarea
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="메모 (선택) — 규격과 다르게 만든 점, AI 결과를 어떻게 검증했는지 적어 주세요"
                className="min-h-[84px] bg-white text-[13px]"
              />
              <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
                <Lock className="h-3.5 w-3.5" /> 체험 미리보기 — 실제 제출·채점은 승인된 응시에서 진행됩니다
              </div>
            </section>

            {/* 하단 CTA */}
            <div className="mt-6 flex flex-col items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-6 text-center">
              <div className="text-[15px] font-semibold text-slate-900">
                이 화면으로 지원자의 <span className="text-indigo-600">AI 활용 역량</span>을 평가합니다
              </div>
              <p className="max-w-xl text-[13px] text-slate-500">
                정답만이 아니라 <b className="text-slate-800">AI에게 던진 지시와 대화 흐름, 작업 과정</b>까지 함께 봅니다.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Link to="/login?tab=signup"><Button className="text-[13px] font-medium">회원가입</Button></Link>
                <a href="/landing.html#inquiry"><Button variant="secondary" className="text-[13px] font-medium">도입 문의</Button></a>
                <Link to="/login"><Button variant="outline" className="text-[13px] font-medium">로그인</Button></Link>
              </div>
            </div>
          </div>
        </main>

        {/* 오른쪽 — AI 작업 공간 (lg 이상). 경계선을 끌어 폭 조절 */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="AI 작업 공간 폭 조절"
          onPointerDown={onResizeDown}
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-border/60 transition-colors hover:bg-primary/40 lg:block"
        />
        <aside style={{ width: chatW }} className="hidden shrink-0 bg-white lg:flex lg:flex-col">
          {chat}
        </aside>
      </div>

      {/* 하단 — 진행률 + 제출 */}
      <footer className="flex h-14 shrink-0 items-center gap-4 border-t bg-white px-4">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">진행</span>
        <div className="h-1.5 max-w-xs flex-1 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-indigo-500 transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-[12px] tabular-nums text-slate-500">{doneCount}/{progress.length}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setSheetOpen(true)}
          className="ml-auto gap-1.5 text-[13px] lg:hidden"
        >
          <MessageSquare className="h-4 w-4" /> AI 작업 공간
        </Button>
        <Button size="sm" disabled className="text-[13px] lg:ml-auto">최종 제출</Button>
      </footer>

      {/* 좁은 화면 — 같은 AI 작업 공간을 시트로 */}
      {sheetOpen && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end bg-slate-900/30 lg:hidden" onClick={() => setSheetOpen(false)}>
          <div
            className="relative flex h-[78vh] flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setSheetOpen(false)}
              className="absolute right-3 top-3 z-10 rounded-md p-1 text-slate-400 hover:bg-slate-100"
              aria-label="닫기"
            >
              <X className="h-4 w-4" />
            </button>
            {chat}
          </div>
        </div>
      )}
    </div>
  );
}
