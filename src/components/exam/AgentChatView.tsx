// AI 작업 공간 화면 부품 — 실제 응시(ExamAgentPanel)와 공개 체험(/demo)이 같이 쓴다.
//
// 화면만 그린다. 서버 연결(실제: exam-agent + E2B 샌드박스, 체험: demo-chat 3턴)은 부모가 맡는다.
// 한쪽만 고치면 다른 쪽과 어긋나던 문제를 없애려고 떼어 냈다.
import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, ArrowUp, Bot, ChevronDown, Download, Eye, FolderOpen, Loader2, Paperclip } from 'lucide-react';
import { cn } from '@/lib/utils';
import ChatMarkdown from './ChatMarkdown';
import { previewKind } from '../../../supabase/functions/_shared/artifactPreview';

export type ChatMsg = { role: 'user' | 'assistant'; text: string };
export type WorkFile = { path: string; name: string; bytes: number; isDir: boolean; task_material?: boolean };

interface Props {
  title?: string;
  status: string;
  connected: boolean;
  /** 대화 앞에 놓이는 안내(작업 공간 열기 카드·만료 안내 등) */
  intro?: ReactNode;
  msgs: ChatMsg[];
  busy: boolean;
  busyText?: string;
  /** 첫 지시 예시. 응시자가 한 번 말하면 숨긴다 */
  suggestions?: string[];
  showSuggestions: boolean;
  errorText?: string;
  files: WorkFile[];
  previewing?: string | null;
  onPreview?: (path: string) => void;
  /** 작업 폴더 파일을 응시자 PC 로 내려받기 */
  onDownload?: (path: string) => void;
  downloading?: string | null;
  input: string;
  onInputChange: (v: string) => void;
  onSend: () => void;
  inputDisabled: boolean;
  placeholder: string;
  onUpload?: () => void;
  uploading?: boolean;
  footnote: string;
  /** 창 버튼(띄우기·크게·내리기) */
  actions?: ReactNode;
  /** 머리띠 끌기 처리 — 띄운 창을 옮길 때 */
  headerProps?: HTMLAttributes<HTMLElement>;
}

/** 이 폭부터 작업 폴더를 대화 오른쪽 열로 옮긴다 */
const WIDE_AT = 760;

const avatar = (size: 'sm' | 'md') => (
  <div className={`flex shrink-0 items-center justify-center ${size === 'md' ? 'h-8 w-8 rounded-xl bg-white/15 ring-1 ring-white/30' : 'mt-0.5 h-7 w-7 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500'}`}>
    <Bot className={size === 'md' ? 'h-4 w-4 text-white' : 'h-3.5 w-3.5 text-white'} />
  </div>
);

export default function AgentChatView(p: Props) {
  const [filesOpen, setFilesOpen] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const fileList = p.files.filter((f) => !f.isDir);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [p.msgs, p.busy]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= WIDE_AT));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const folder = fileList.length > 0 && (
    <WorkFolder {...p} files={fileList} wide={wide} open={wide || filesOpen} onToggle={() => setFilesOpen((v) => !v)} />
  );

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col overflow-hidden border-l-2 border-indigo-500/60 bg-indigo-50 text-foreground">
      {/* 시험 화면(흰 바탕)과 한눈에 구분되도록 AI 작업 공간은 남색 머리띠 + 옅은 남색 바탕 */}
      <header
        {...p.headerProps}
        className={cn('flex shrink-0 items-center gap-2.5 bg-gradient-to-r from-indigo-700 to-violet-700 py-2.5 pl-4 pr-2.5 text-white', p.headerProps?.className)}
      >
        {avatar('md')}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[14px] font-semibold">
            <span className="truncate">{p.title ?? 'AI 작업 공간'}</span>
            {p.connected && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-300" title="연결됨" />}
          </div>
          <div className="truncate text-[11.5px] text-indigo-100">{p.status}</div>
        </div>
        {p.actions}
      </header>

      {/* 외부 AI 사용 경고 — 항상 채팅 위에 보인다 */}
      <div role="note" className="flex shrink-0 items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] leading-snug text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <p>
          <b>외부 AI(ChatGPT 등)를 쓰면 시험 기록이 남지 않아 불이익을 받습니다.</b> 결과물만이 아니라 이 창에서 AI와 나눈 대화·실행 과정이 모두 기록되어 채점에 반영됩니다.
        </p>
      </div>

      <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
      <div ref={logRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5">
        {p.intro}

        {p.msgs.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex items-start gap-2.5'}>
            {m.role === 'assistant' && avatar('sm')}
            <div
              className={
                m.role === 'user'
                  ? 'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2.5 text-[14px] leading-relaxed text-primary-foreground shadow-sm'
                  : 'max-w-[92%] min-w-0 break-words rounded-2xl rounded-tl-md border bg-card px-3.5 py-2.5 text-[14px] leading-relaxed text-foreground shadow-sm'
              }
            >
              {m.role === 'assistant' ? <ChatMarkdown text={m.text} /> : m.text}
            </div>
          </div>
        ))}

        {p.showSuggestions && !p.busy && (p.suggestions?.length ?? 0) > 0 && (
          <div className="flex flex-wrap gap-2 pl-9">
            {p.suggestions!.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => p.onInputChange(t)}
                className="rounded-full border bg-card px-3 py-1.5 text-[12px] text-foreground/80 shadow-sm hover:border-primary/40 hover:text-primary"
              >
                {t}
              </button>
            ))}
          </div>
        )}

        {p.busy && (
          <div className="flex items-center gap-2.5">
            {avatar('sm')}
            <div className="flex items-center gap-2 rounded-2xl border bg-card px-3.5 py-2.5 text-[13px] text-muted-foreground shadow-sm">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {p.busyText ?? '샌드박스에서 작업 중…'}
            </div>
          </div>
        )}

        {p.errorText && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12.5px] text-destructive">{p.errorText}</div>
        )}
      </div>

      {!wide && folder}

      <div className="shrink-0 border-t border-indigo-100 bg-white/80 p-3">
        <div className="rounded-2xl border bg-background shadow-sm focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15">
          <Textarea
            value={p.input}
            onChange={(e) => {
              p.onInputChange(e.target.value);
              const el = e.target;
              el.style.height = 'auto';
              el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                p.onSend();
              }
            }}
            placeholder={p.placeholder}
            disabled={p.inputDisabled}
            rows={2}
            className="min-h-[56px] resize-none border-0 bg-transparent px-3.5 pt-3 text-[14px] leading-relaxed shadow-none focus-visible:ring-0"
          />
          <div className="flex items-center justify-between px-2 pb-2">
            {p.onUpload ? (
              <Button
                onClick={p.onUpload}
                disabled={p.inputDisabled || p.uploading}
                size="sm"
                variant="ghost"
                title="내 PC 파일을 작업 폴더에 올리기"
                className="h-8 gap-1.5 px-2 text-[12px] text-muted-foreground"
              >
                {p.uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                파일 올리기
              </Button>
            ) : <span />}
            <span className="ml-auto mr-2 min-w-0 truncate text-[10.5px] text-muted-foreground">{p.footnote}</span>
            <Button
              onClick={p.onSend}
              disabled={p.inputDisabled || !p.input.trim()}
              size="icon"
              className="h-8 w-8 shrink-0 rounded-full"
              aria-label="보내기"
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
      </div>
      {wide && folder}
      </div>
    </div>
  );
}

const fileButton = 'flex shrink-0 items-center gap-1 rounded border bg-card px-2 py-0.5 text-[11px] font-medium hover:bg-muted disabled:opacity-50';

/** 작업 폴더 — 좁으면 입력창 위에 접히는 목록, 넓으면 대화 오른쪽 열 */
function WorkFolder({ files, wide, open, onToggle, ...p }: Props & { wide: boolean; open: boolean; onToggle: () => void }) {
  const title = (
    <>
      <FolderOpen className="h-3.5 w-3.5 shrink-0" />
      작업 폴더 <span className="font-normal">({files.length})</span>
    </>
  );
  const hint = '제출은 문항 아래 [제출] 칸에서';
  return (
    <div className={wide ? 'flex w-[300px] shrink-0 flex-col border-l border-indigo-100 bg-white/80' : 'shrink-0 border-t border-indigo-100 bg-white/80'}>
      {wide ? (
        <div className="px-4 pb-2 pt-3 text-[12px] font-semibold text-muted-foreground">
          <div className="flex items-center gap-2">{title}</div>
          <p className="mt-0.5 text-[11.5px] font-normal">{hint}</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          className="flex w-full items-center gap-2 px-4 py-2 text-left text-[12px] font-semibold text-muted-foreground hover:bg-muted/40"
          aria-expanded={open}
        >
          {title}
          <span className="ml-1 truncate font-normal">· {hint}</span>
          <ChevronDown className={cn('ml-auto h-3.5 w-3.5 shrink-0 transition-transform', !open && '-rotate-90')} />
        </button>
      )}
      {open && (
        <div className={wide ? 'min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3' : 'max-h-36 space-y-1 overflow-y-auto px-4 pb-2.5'}>
          {files.map((f) => (
            <div key={f.path} className={cn('flex items-center gap-2 text-[12.5px]', wide && 'flex-wrap rounded-lg border bg-card px-3 py-2')}>
              <span className={cn('min-w-0 truncate', wide ? 'basis-full' : 'flex-1')} title={f.name}>{f.name}</span>
              {f.task_material && (
                <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-600/15">
                  과제 자료
                </span>
              )}
              <span className={cn('shrink-0 text-[11px] text-muted-foreground', wide && 'mr-auto')}>{f.bytes.toLocaleString()}B</span>
              {p.onPreview && previewKind(f.name) !== 'none' && (
                <button type="button" onClick={() => p.onPreview!(f.path)} disabled={p.previewing === f.path} className={fileButton}>
                  {p.previewing === f.path ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
                  보기
                </button>
              )}
              {p.onDownload && (
                <button
                  type="button"
                  onClick={() => p.onDownload!(f.path)}
                  disabled={p.downloading === f.path}
                  aria-label={`${f.name} 내려받기`}
                  className={fileButton}
                >
                  {p.downloading === f.path ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                  받기
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
