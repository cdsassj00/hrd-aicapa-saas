// AI 작업 공간 화면 부품 — 실제 응시(ExamAgentPanel)와 공개 체험(/demo)이 같이 쓴다.
//
// 화면만 그린다. 서버 연결(실제: exam-agent + E2B 샌드박스, 체험: demo-chat 3턴)은 부모가 맡는다.
// 한쪽만 고치면 다른 쪽과 어긋나던 문제를 없애려고 떼어 냈다.
import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, ArrowUp, ArrowUpRight, Download, Eye, FolderOpen, Loader2, Paperclip, Sparkle } from 'lucide-react';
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

export default function AgentChatView(p: Props) {
  // 과제 자료만 있으면 접어 두고, AI가 결과 파일을 만들면 펼친다. 응시자가 직접 여닫으면 그대로 따른다.
  const [filesChoice, setFilesChoice] = useState<boolean | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const fileList = p.files.filter((f) => !f.isDir);
  const filesOpen = filesChoice ?? fileList.some((f) => !f.task_material);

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

  const folder = fileList.length > 0 && (wide || filesOpen) && <WorkFolder {...p} files={fileList} wide={wide} />;

  return (
    // 시험 화면(흰 바탕)과 구분되게 작업 공간은 옅은 회색 바탕
    <div ref={rootRef} className="flex h-full min-h-0 flex-col overflow-hidden bg-muted text-foreground">
      <header
        {...p.headerProps}
        className={cn('flex shrink-0 items-center gap-2.5 pl-[26px] pr-4 pt-[22px]', p.headerProps?.className)}
      >
        <Sparkle className="h-5 w-5 shrink-0" strokeWidth={1.6} />
        <h2 className="shrink-0 text-[18px] font-semibold leading-7">{p.title ?? 'AI 작업 공간'}</h2>
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px] text-muted-foreground" title={p.status}>
          {p.connected && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" aria-hidden />}
          <span className="truncate">{p.status}</span>
        </span>
        {p.actions}
      </header>

      {/* 과정이 평가된다는 안내와 외부 AI 경고 — 항상 대화 위에 보인다 */}
      <div role="note" className="mx-[26px] shrink-0 border-b pb-3.5 pt-2.5 text-[13px] leading-relaxed">
        <p className="text-muted-foreground">대화와 실행 과정도 평가에 반영됩니다. AI의 답을 직접 검증한 뒤 제출하세요.</p>
        <p className="mt-1 flex items-start gap-1.5 font-medium text-warning">
          <AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          외부 AI(ChatGPT 등)를 쓰면 시험 기록이 남지 않아 불이익을 받습니다.
        </p>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={logRef} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-[26px] py-5">
            {p.intro}

            {p.msgs.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-[13px] rounded-br-[3px] bg-chat-user px-4 py-3 text-[14px] leading-relaxed">
                  {m.text}
                </div>
              ) : (
                <div key={i} className="min-w-0">
                  <AssistantLabel />
                  <ChatMarkdown text={m.text} />
                </div>
              ),
            )}

            {p.showSuggestions && !p.busy && (p.suggestions?.length ?? 0) > 0 && (
              <div className="flex flex-col items-start gap-2">
                {p.suggestions!.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => p.onInputChange(t)}
                    className="flex items-center gap-2.5 rounded-[7px] border border-input bg-background px-3 py-2 text-left text-[13px] hover:border-primary hover:text-primary"
                  >
                    <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={1.7} /> {t}
                  </button>
                ))}
              </div>
            )}

            {p.busy && (
              <div role="status">
                <AssistantLabel />
                <p className="flex items-center gap-2 text-[14px] text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> {p.busyText ?? '샌드박스에서 작업 중…'}
                </p>
              </div>
            )}

            {p.errorText && (
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-[13px] text-destructive">{p.errorText}</div>
            )}
          </div>

          {!wide && folder}

          <div className="shrink-0 px-[26px] pb-5 pt-2">
            <div className="rounded-[9px] border border-input bg-background focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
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
                className="min-h-[56px] resize-none border-0 bg-transparent px-4 pt-3.5 text-[14px] leading-relaxed shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              <div className="flex items-center gap-1 px-2.5 pb-2.5">
                {fileList.length > 0 && !wide && (
                  <button
                    type="button"
                    onClick={() => setFilesChoice(!filesOpen)}
                    aria-expanded={filesOpen}
                    className="flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <FolderOpen className="h-[17px] w-[17px]" strokeWidth={1.7} /> 작업 폴더 ({fileList.length})
                  </button>
                )}
                {p.onUpload && (
                  <button
                    type="button"
                    onClick={p.onUpload}
                    disabled={p.inputDisabled || p.uploading}
                    title="내 PC 파일을 작업 폴더에 올리기"
                    className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                  >
                    {p.uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" strokeWidth={1.7} />}
                    파일 올리기
                  </button>
                )}
                <span className="ml-auto mr-1.5 min-w-0 truncate text-[12px] text-muted-foreground" title={p.footnote}>{p.footnote}</span>
                <button
                  type="button"
                  onClick={p.onSend}
                  disabled={p.inputDisabled || !p.input.trim()}
                  aria-label="보내기"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-35"
                >
                  <ArrowUp className="h-[18px] w-[18px]" strokeWidth={1.9} />
                </button>
              </div>
            </div>
          </div>
        </div>
        {wide && folder}
      </div>
    </div>
  );
}

function AssistantLabel() {
  return (
    <p className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold">
      <Sparkle className="h-4 w-4" strokeWidth={1.7} /> AI 도우미
    </p>
  );
}

const fileButton = 'flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50';

/** 작업 폴더 — 좁으면 입력창 위 목록(입력창의 [작업 폴더] 단추로 여닫음), 넓으면 대화 오른쪽 열 */
function WorkFolder({ files, wide, ...p }: Props & { wide: boolean }) {
  return (
    <div className={wide ? 'flex w-[300px] shrink-0 flex-col border-l bg-background' : 'mx-[26px] shrink-0 rounded-[9px] border bg-background'}>
      <div className={cn('flex items-baseline gap-2 px-4', wide ? 'pb-2 pt-4' : 'pt-2.5')}>
        <span className="shrink-0 text-[13px] font-semibold">작업 폴더{wide && ` (${files.length})`}</span>
        <span className="truncate text-[12.5px] text-muted-foreground">제출은 문항 아래 [제출] 칸에서</span>
      </div>
      <div className={cn('overflow-y-auto px-4', wide ? 'min-h-0 flex-1 divide-y pb-3' : 'max-h-36 pb-2 pt-1')}>
        {files.map((f) => (
          <div key={f.path} className={cn('flex items-center gap-1.5 py-1 text-[13px]', wide && 'flex-wrap py-2.5')}>
            <span className={cn('min-w-0 truncate', wide ? 'basis-full' : 'flex-1')} title={f.name}>{f.name}</span>
            {f.task_material && (
              <span className="shrink-0 rounded border px-1.5 text-[11.5px] text-muted-foreground">과제 자료</span>
            )}
            <span className={cn('shrink-0 text-[12px] text-muted-foreground', wide && 'mr-auto')}>{f.bytes.toLocaleString()}B</span>
            {p.onPreview && previewKind(f.name) !== 'none' && (
              <button type="button" onClick={() => p.onPreview!(f.path)} disabled={p.previewing === f.path} className={fileButton}>
                {p.previewing === f.path ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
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
                {p.downloading === f.path ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                받기
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
