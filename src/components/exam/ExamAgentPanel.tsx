// 시험 에이전트 패널 — 응시자가 시험 중 쓰는 AI 작업 공간.
//
// 랜딩에서 약속한 "과정까지 평가"의 응시자 쪽 화면이다. 대화·명령 실행·생성 파일이
// 전부 서버(exam-agent)에 기록되고, 그 기록이 채점 근거가 된다.
//
// 화면 규칙
//   · 응시 화면 오른쪽 칸에 고정된다(3단 배치: 문항 목록 · 문항 · AI 작업 공간).
//     떠 있는 창은 문항 본문을 가렸다. 부모가 높이를 주고 이 패널은 그 높이를 채운다.
//   · 라이트 톤 — 시험 화면과 한 몸처럼. AI 답은 본문처럼, 응시자 메시지만 말풍선.
//   · 샌드박스는 응시자가 [작업 공간 열기]를 눌러야 시작한다(문항마다 비용이 든다).
//   · 샌드박스가 죽으면(수명 만료) 다시 시작 버튼을 내보낸다.
import { useCallback, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Bot, Loader2, Play, RefreshCw } from 'lucide-react';
import AgentWorkspaceFrame from './AgentWorkspaceFrame';
import AgentChatView, { type ChatMsg, type WorkFile } from './AgentChatView';
import { ArtifactPreviewDialog, base64ToBytes, downloadBytes, usePreview } from './ArtifactPreview';
import { taskFilesNotice } from '../../../supabase/functions/_shared/taskFiles';
import { sharedWorkspaceNotice } from '../../../supabase/functions/_shared/workspaceShare';
import { greetingSubmitLine } from './submitGuidance';

type Msg = ChatMsg;
export type SandboxFile = WorkFile;

const SUGGESTIONS = [
  '작업 폴더의 과제 자료를 열어 구조부터 알려 줘',
  '규격(요구 사항)을 항목별로 정리해 줘',
  '결과를 원본 자료와 대조해 검증해 줘',
];

interface Props {
  sessionId: string;
  questionId: string;
  /** 문항이 바뀌면 작업 공간도 바뀐다 */
  questionLabel?: string;
  /** 작업 폴더가 바뀔 때마다 알린다 — 답안 칸이 제출할 결과물 목록을 그린다 */
  onFilesChange?: (files: SandboxFile[], questionId: string) => void;
  /** 작업 공간을 쓰지 않는 문항에 있으면 false — 화면에서만 감추고 대화는 남겨 둔다 */
  active?: boolean;
}

/** 문항 하나의 작업 상태 */
interface Work {
  agentId: string | null;
  starting: boolean;
  expired: boolean;
  msgs: Msg[];
  input: string;
  busy: boolean;
  files: SandboxFile[];
  turnsLeft: number | null;
  uploading: boolean;
}
const EMPTY: Work = { agentId: null, starting: false, expired: false, msgs: [], input: '', busy: false, files: [], turnsLeft: null, uploading: false };

function greeting(taskFiles: number, shared = false): Msg {
  const notice = taskFilesNotice(taskFiles);
  return {
    role: 'assistant',
    text:
      '작업 공간이 열렸습니다. 무엇을 할지 말씀해 주시면 샌드박스에서 직접 실행합니다.' +
      (shared ? `\n${sharedWorkspaceNotice()}` : '') +
      (notice ? `\n${notice}` : '') +
      `\n${greetingSubmitLine()}`,
  };
}

export default function ExamAgentPanel({ sessionId, questionId, questionLabel, onFilesChange, active = true }: Props) {
  const { toast } = useToast();
  // 문항마다 따로 둔다. 문항을 옮겨도 대화가 남고, AI가 답하는 사이 옮겨도 그 답은 물어본 문항에 붙는다.
  const [works, setWorks] = useState<Record<string, Work>>({});
  const { agentId, starting, expired, msgs, input, busy, files, turnsLeft, uploading } = works[questionId] ?? EMPTY;
  const patch = useCallback((change: Partial<Work> | ((w: Work) => Partial<Work>)) => {
    setWorks((all) => {
      const w = all[questionId] ?? EMPTY;
      return { ...all, [questionId]: { ...w, ...(typeof change === 'function' ? change(w) : change) } };
    });
  }, [questionId]);
  const say = useCallback((m: Msg) => patch((w) => ({ msgs: [...w.msgs, m] })), [patch]);

  const filesCb = useRef(onFilesChange);
  filesCb.current = onFilesChange;
  const setFiles = useCallback((f: SandboxFile[]) => {
    patch({ files: f });
    filesCb.current?.(f, questionId);
  }, [patch, questionId]);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const preview = usePreview();
  const fileRef = useRef<HTMLInputElement>(null);

  const call = useCallback(
    async (body: Record<string, unknown>) => {
      const { data, error } = await supabase.functions.invoke('exam-agent', {
        body: { session_id: sessionId, question_id: questionId, ...body },
      });
      if (error) {
        // 엣지 함수가 본문에 담아 보낸 사유를 살린다 — "Edge Function returned a
        // non-2xx status code" 만 보여 주면 응시자가 할 수 있는 조치가 없다.
        let detail = '';
        try {
          const res = (error as { context?: Response }).context;
          if (res) {
            const parsed = await res.clone().json().catch(() => null);
            detail = parsed?.error ?? '';
            if (parsed?.expired) patch({ expired: true });
          }
        } catch { /* 본문이 없으면 메시지만 쓴다 */ }
        throw new Error(detail || error.message);
      }
      if (data?.expired) patch({ expired: true });
      if (data?.error) throw new Error(data.error);
      return data as Record<string, unknown>;
    },
    [sessionId, questionId, patch],
  );

  const start = useCallback(async () => {
    patch({ starting: true });
    try {
      const data = await call({ action: 'start' });
      patch((w) => ({
        agentId: String(data.agent_id),
        expired: false,
        msgs: w.msgs.length ? w.msgs : [greeting(Number(data.task_files ?? 0), !!data.shared)],
      }));
      const f = await call({ action: 'files' }).catch(() => null);
      if (f?.files) setFiles(f.files as SandboxFile[]);
    } catch (e) {
      toast({
        title: '작업 공간을 열지 못했습니다',
        description: e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요.',
        variant: 'destructive',
      });
    } finally {
      patch({ starting: false });
    }
  }, [call, patch, setFiles, toast]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || busy || !agentId) return;
    patch((w) => ({ input: '', busy: true, msgs: [...w.msgs, { role: 'user', text }] }));
    try {
      const data = await call({ action: 'chat', message: text });
      say({ role: 'assistant', text: String(data.reply ?? '') });
      if (Array.isArray(data.files)) setFiles(data.files as SandboxFile[]);
      if (typeof data.turns_left === 'number') patch({ turnsLeft: data.turns_left });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '요청이 실패했습니다.';
      say({ role: 'assistant', text: `[오류] ${msg}` });
    } finally {
      patch({ busy: false });
    }
  }, [agentId, busy, call, input, patch, say, setFiles]);

  // 만든 산출물(차트·HTML·표)을 시험 화면 안에서 바로 본다 — 제출 전에 결과를 확인하는 것도 실무 역량이다.
  const openPreview = useCallback(
    async (path: string) => {
      setPreviewing(path);
      try {
        const data = await call({ action: 'preview', path });
        if (!data.ok) throw new Error(String(data.error || '미리보기를 열 수 없습니다.'));
        preview.open({ name: String(data.name), bytes: base64ToBytes(String(data.content_base64)) });
      } catch (e) {
        toast({ title: '미리보기 실패', description: e instanceof Error ? e.message : '다시 시도해 주세요.', variant: 'destructive' });
      } finally {
        setPreviewing(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- preview.open 은 setState 라 고정
    [call, toast],
  );

  // 작업 폴더 파일을 응시자 PC 로 — 내려받기는 과정 기록에 남지 않는다(보기와 같음).
  const [downloading, setDownloading] = useState<string | null>(null);
  const downloadFile = useCallback(
    async (path: string) => {
      setDownloading(path);
      try {
        const data = await call({ action: 'download', path });
        if (!data.ok) throw new Error(String(data.error || '내려받지 못했습니다.'));
        downloadBytes({ name: String(data.name), bytes: base64ToBytes(String(data.content_base64)) });
      } catch (e) {
        toast({ title: '내려받기 실패', description: e instanceof Error ? e.message : '다시 시도해 주세요.', variant: 'destructive' });
      } finally {
        setDownloading(null);
      }
    },
    [call, toast],
  );

  // 응시자 PC 파일을 작업 폴더로. 과제 자료를 직접 들고 오는 문항이 있다.
  const uploadFile = useCallback(
    async (file: File) => {
      if (file.size > 10 * 1024 * 1024) {
        toast({ title: '파일이 너무 큽니다', description: '10MB 이하만 올릴 수 있습니다.', variant: 'destructive' });
        return;
      }
      patch({ uploading: true });
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        // btoa 는 문자열만 받는다. 큰 파일에서 스택이 터지지 않게 끊어서 만든다.
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) {
          bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        }
        const data = await call({ action: 'upload', name: file.name, content_base64: btoa(bin) });
        if (Array.isArray(data.files)) setFiles(data.files as SandboxFile[]);
        say({ role: 'assistant', text: `${data.path} 를 작업 폴더에 올렸습니다.` });
      } catch (e) {
        toast({
          title: '업로드 실패',
          description: e instanceof Error ? e.message : '다시 시도해 주세요.',
          variant: 'destructive',
        });
      } finally {
        patch({ uploading: false });
      }
    },
    [call, patch, say, setFiles, toast],
  );

  if (!active) return null;

  const hasUserMsg = msgs.some((m) => m.role === 'user');

  const intro = (
    <>
      {!agentId && !starting && (
        <div className="mx-auto max-w-sm rounded-2xl border bg-card p-5 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-500">
            <Bot className="h-5 w-5 text-white" />
          </div>
          <p className="text-[14px] font-semibold">이 문항은 AI와 함께 풉니다</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
            작업 공간을 열면 AI가 과제 자료를 읽고, 코드를 실행하고, 결과 파일을 만듭니다.
          </p>
          <Button onClick={() => void start()} className="mt-4 w-full gap-2">
            <Play className="h-4 w-4" /> 작업 공간 열기
          </Button>
        </div>
      )}
      {starting && (
        <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> 샌드박스를 준비하고 있습니다…
        </div>
      )}
      {expired && agentId && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-800">
          샌드박스 수명이 끝났습니다. 대화 기록은 남아 있고 작업 폴더는 비워집니다.
          <Button onClick={() => void start()} size="sm" variant="secondary" className="mt-2 w-full gap-2">
            <RefreshCw className="h-3.5 w-3.5" /> 다시 열기
          </Button>
        </div>
      )}
    </>
  );

  return (
    <>
      {/* 응시 중에는 내려받기를 막는다 — 시험 자료 유출 방지. 보기만. */}
      <ArtifactPreviewDialog source={preview.source} onClose={preview.close} allowDownload />
      <input
        ref={fileRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void uploadFile(f);
          e.target.value = '';
        }}
      />
      <AgentWorkspaceFrame questionId={questionId} busy={busy || starting} replies={msgs.filter((m) => m.role === 'assistant').length}>
      {({ actions, headerProps }) => (
      <AgentChatView
        actions={actions}
        headerProps={headerProps}
        status={
          (questionLabel ? `${questionLabel} · ` : '') +
          (expired ? '샌드박스 만료' : agentId ? '샌드박스 연결됨' : '준비 중') +
          (turnsLeft !== null ? ` · 남은 대화 ${turnsLeft}회` : '')
        }
        connected={!!agentId && !expired}
        intro={intro}
        msgs={msgs}
        busy={busy}
        suggestions={SUGGESTIONS}
        showSuggestions={!!agentId && !hasUserMsg}
        files={files}
        previewing={previewing}
        onDownload={(path) => void downloadFile(path)}
        downloading={downloading}
        onPreview={(path) => void openPreview(path)}
        input={input}
        onInputChange={(v) => patch({ input: v })}
        onSend={() => void send()}
        inputDisabled={!agentId || busy}
        placeholder={agentId ? 'AI에게 지시할 내용을 입력하세요' : '작업 공간을 먼저 열어 주세요'}
        onUpload={() => fileRef.current?.click()}
        uploading={uploading}
        footnote="Enter 보내기 · Shift+Enter 줄바꿈"
      />
      )}
      </AgentWorkspaceFrame>
    </>
  );
}
