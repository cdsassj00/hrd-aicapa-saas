// [제출] 칸의 "제출할 결과물" 목록 화면 부품 — 실제 응시(AgentSubmitPicker)와 공개 체험이 같이 쓴다.
// 서버 연결(제출·취소)은 부모가 onToggle 로 맡는다.
import { Checkbox } from '@/components/ui/checkbox';
import { AlertTriangle, FileCheck2, Loader2 } from 'lucide-react';
import type { WorkFile } from './AgentChatView';
import { FINAL_ONLY_NOTICE } from './submitGuidance';

interface Props {
  /** 작업 폴더 전체 — 폴더와 과제 자료는 여기서 걸러 낸다 */
  files: WorkFile[];
  submitted: string[];
  busyPath: string | null;
  onToggle: (path: string, on: boolean) => void;
}

export default function SubmitPickerView({ files, submitted, busyPath, onToggle }: Props) {
  // 작업 공간을 다시 열기 전(새로고침 직후 등)에는 목록이 비어 있을 수 있다. 이미 제출한 것은 그래도 보여 준다.
  const listed = files.filter((f) => !f.isDir && !f.task_material);
  const candidates: WorkFile[] = [
    ...listed,
    ...submitted
      .filter((p) => !listed.some((f) => f.path === p))
      .map((p) => ({ path: p, name: p.split('/').pop() || p, bytes: 0, isDir: false })),
  ];

  return (
    <div className="rounded-[9px] border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <FileCheck2 className="h-[18px] w-[18px]" strokeWidth={1.7} />
        <span className="text-[14px] font-semibold">제출할 결과물</span>
        <span className="text-[13px] text-muted-foreground">AI 작업 공간에서 만든 파일 중 답안으로 낼 것을 고르세요</span>
      </div>
      {candidates.length === 0 ? (
        <p className="rounded-lg bg-muted px-3.5 py-3 text-[13px] text-muted-foreground">
          아직 만든 결과물이 없습니다. AI 작업 공간에서 결과 파일을 만들면 여기에 나타납니다.
          (과제 자료는 제출 대상이 아닙니다.)
        </p>
      ) : (
        <>
        <p className="mb-3 flex items-start gap-2 text-[13px] leading-relaxed text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
          <span>{FINAL_ONLY_NOTICE}</span>
        </p>
        <ul className="space-y-1.5">
          {candidates.map((f) => {
            const on = submitted.includes(f.path);
            return (
              <li key={f.path}>
                <label className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-[14px] ${on ? 'border-primary bg-sidebar-accent' : 'hover:bg-muted'}`}>
                  <Checkbox
                    checked={on}
                    disabled={busyPath === f.path}
                    onCheckedChange={(v) => onToggle(f.path, v === true)}
                    aria-label={`${f.name} 제출`}
                  />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  {f.bytes > 0 && <span className="shrink-0 text-[12.5px] text-muted-foreground">{f.bytes.toLocaleString()}B</span>}
                  {busyPath === f.path
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                    : on && <span className="shrink-0 text-[12.5px] font-semibold text-primary">제출됨</span>}
                </label>
              </li>
            );
          })}
        </ul>
        </>
      )}
    </div>
  );
}
