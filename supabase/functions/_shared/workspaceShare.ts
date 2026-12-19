// 공유 작업 공간 — 연속 과제처럼 앞 단계 결과물을 다음 단계에서 이어 쓰는 문항 묶음.
//
// 기본은 문항마다 작업 공간(샌드박스)이 따로다. 문항의 answer_key.meta.workspace_group 이 같으면
// 같은 응시 안에서 그 문항들이 샌드박스 하나를 함께 쓴다.
//   - 작업 공간 기록(exam_agent_sessions)은 문항마다 따로 둔다 → AI 대화·대화 횟수·제출 파일·채점은 문항별 그대로
//   - sandbox_id 만 같다 → 작업 폴더(파일·설치한 패키지)가 이어진다
//   - AI 대화는 단계마다 새로 시작한다. 앞 단계 맥락을 AI 에 다시 넘기는 것이 평가 대상(맥락 관리)이다
//
// 순수 모듈 — 엣지 함수와 화면이 같이 쓴다(설계문서 §8).
import type { TaskFile } from "./taskFiles.ts";

/** 문항의 공유 작업 공간 묶음 이름. 없으면 null(문항 전용 작업 공간) */
export function workspaceGroupOf(answerKey: unknown): string | null {
  const meta = ((answerKey ?? {}) as { meta?: { workspace_group?: unknown } }).meta;
  const g = meta?.workspace_group;
  return typeof g === "string" && g.trim() ? g.trim() : null;
}

export interface WorkspaceRow {
  id: string;
  question_id: string | null;
  sandbox_id: string | null;
  status: string | null;
  last_active_at?: string | null;
  /** 이 작업 공간 문항의 묶음 이름 */
  group: string | null;
  task_files: TaskFile[];
}

/**
 * 이어서 쓸 샌드박스 후보 — 같은 묶음의 다른 문항 중 살아 있는(active) 것, 최근에 쓴 순.
 * 같은 샌드박스를 여러 행이 가리킬 수 있으므로 sandbox_id 기준으로 한 번씩만 돌려준다.
 */
export function sharedSandboxCandidates(rows: WorkspaceRow[], group: string, selfQuestionId: string | null): WorkspaceRow[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => r.group === group && r.question_id !== selfQuestionId && r.status === "active" && !!r.sandbox_id)
    .sort((a, b) => String(b.last_active_at ?? "").localeCompare(String(a.last_active_at ?? "")))
    .filter((r) => (seen.has(r.sandbox_id!) ? false : (seen.add(r.sandbox_id!), true)));
}

/** 같은 묶음 문항들이 넣어 준 과제 자료를 합친다(같은 경로는 뒤의 것). 응시자가 만든 파일은 들어가지 않는다 */
export function mergeTaskFiles(...lists: TaskFile[][]): TaskFile[] {
  const byPath = new Map<string, TaskFile>();
  for (const list of lists) for (const t of list) byPath.set(t.path, t);
  return [...byPath.values()];
}

/** 이 샌드박스를 꺼도 되는가 — 같은 샌드박스를 쓰는 다른 작업 공간이 살아 있으면 끄지 않는다 */
export function canDisposeSandbox(sandboxId: string, rows: Pick<WorkspaceRow, "id" | "sandbox_id" | "status">[], selfId: string): boolean {
  return !rows.some((r) => r.id !== selfId && r.sandbox_id === sandboxId && r.status === "active");
}

/** 공유 작업 공간을 처음 열 때 응시자에게 알릴 문장 */
export function sharedWorkspaceNotice(): string {
  return "앞 단계와 같은 작업 공간입니다. 앞 단계에서 만든 파일이 작업 폴더에 그대로 있습니다. " +
    "AI 대화는 이 단계부터 새로 시작하니, 앞 단계 내용이 필요하면 직접 알려 주세요.";
}
