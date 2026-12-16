// 작업형 문항의 [제출] 칸 — AI 작업 공간에서 만든 결과물 중 답안으로 낼 것을 고른다.
//
// 화면 규칙
//   · AI 작업 공간은 작업만 하는 곳이다. 제출은 문항 아래 이 칸에서만 한다.
//   · 시스템이 넣어 준 과제 자료는 목록에 나오지 않는다(서버도 그대로 제출하면 거부한다).
//   · 체크하면 제출(exam-agent submit), 끄면 제출 취소(unsubmit). 채점은 제출된 것만 본다.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { FileCheck2, Loader2 } from 'lucide-react';
import type { SandboxFile } from './ExamAgentPanel';

interface Props {
  sessionId: string;
  questionId: string;
  files: SandboxFile[];
  submitted: string[];
  onSubmittedChange: (paths: string[]) => void;
}

/** 제출 후보 — 폴더와 과제 자료를 뺀 응시자 작업물 */
function submittableFiles(files: SandboxFile[]): SandboxFile[] {
  return files.filter((f) => !f.isDir && !f.task_material);
}

export default function AgentSubmitPicker({ sessionId, questionId, files, submitted, onSubmittedChange }: Props) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const call = useCallback(async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('exam-agent', {
      body: { session_id: sessionId, question_id: questionId, ...body },
    });
    if (error) {
      let detail = '';
      try {
        const res = (error as { context?: Response }).context;
        const parsed = res ? await res.clone().json().catch(() => null) : null;
        detail = parsed?.error ?? '';
      } catch { /* 본문 없음 */ }
      throw new Error(detail || error.message);
    }
    if (data?.error) throw new Error(data.error);
    return data as Record<string, unknown>;
  }, [sessionId, questionId]);

  // 문항에 들어올 때 이미 제출한 결과물을 다시 불러온다(새로고침·문항 이동 후에도 유지).
  useEffect(() => {
    let alive = true;
    call({ action: 'submitted' })
      .then((d) => { if (alive && Array.isArray(d.paths)) onSubmittedChange(d.paths as string[]); })
      .catch(() => { /* 작업 공간을 아직 안 열었으면 제출된 것도 없다 */ });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 문항이 바뀔 때만
  }, [questionId]);

  const toggle = async (path: string, on: boolean) => {
    setBusy(path);
    try {
      await call({ action: on ? 'submit' : 'unsubmit', path });
      onSubmittedChange(on ? [...new Set([...submitted, path])] : submitted.filter((p) => p !== path));
    } catch (e) {
      toast({
        title: on ? '제출하지 못했습니다' : '제출 취소에 실패했습니다',
        description: e instanceof Error ? e.message : '다시 시도해 주세요.',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  // 작업 공간을 다시 열기 전(새로고침 직후 등)에는 목록이 비어 있을 수 있다. 이미 제출한 것은 그래도 보여 준다.
  const listed = submittableFiles(files);
  const candidates: SandboxFile[] = [
    ...listed,
    ...submitted
      .filter((p) => !listed.some((f) => f.path === p))
      .map((p) => ({ path: p, name: p.split('/').pop() || p, bytes: 0, isDir: false })),
  ];

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-2 flex items-center gap-2">
        <FileCheck2 className="h-4 w-4 text-primary" />
        <span className="text-[13px] font-semibold">제출할 결과물</span>
        <span className="text-[11.5px] text-muted-foreground">AI 작업 공간에서 만든 파일 중 답안으로 낼 것을 고르세요</span>
      </div>
      {candidates.length === 0 ? (
        <p className="rounded-lg bg-muted/50 px-3 py-3 text-[12.5px] text-muted-foreground">
          아직 만든 결과물이 없습니다. 오른쪽 AI 작업 공간에서 결과 파일을 만들면 여기에 나타납니다.
          (과제 자료는 제출 대상이 아닙니다.)
        </p>
      ) : (
        <ul className="space-y-1.5">
          {candidates.map((f) => {
            const on = submitted.includes(f.path);
            return (
              <li key={f.path}>
                <label className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-[13px] ${on ? 'border-primary/40 bg-primary/5' : 'hover:bg-muted/40'}`}>
                  <Checkbox
                    checked={on}
                    disabled={busy === f.path}
                    onCheckedChange={(v) => void toggle(f.path, v === true)}
                    aria-label={`${f.name} 제출`}
                  />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  {f.bytes > 0 && <span className="shrink-0 text-[11px] text-muted-foreground">{f.bytes.toLocaleString()}B</span>}
                  {busy === f.path
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                    : on && <span className="shrink-0 text-[11px] font-semibold text-primary">제출됨</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
