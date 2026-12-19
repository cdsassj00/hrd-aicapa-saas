// 작업 공간에서 제출한 파일 — 저장소(answer-files) 경로와 채점·화면에 보일 이름.
//
// 예전 경로는 `<세션>/agent/<파일 이름>` 이었다. 문항 구분이 없어서 두 작업형 문항에서
// 같은 이름(판단력 문항 공통 `검토결과.md`, 흔한 `summary.csv` 등)을 제출하면 뒤 파일이
// 앞 파일을 덮어썼고, 앞 문항이 뒤 문항 파일로 채점됐다. 또 한글 파일 이름은 글자 수만
// 남기고 `_` 로 바뀌어(저장소 키는 ASCII 만 안전), 같은 문항 안에서도 길이가 같은 한글
// 이름끼리 덮어썼다.
// 이제 `<세션>/agent/<작업 공간>/<경로 해시>-<이름>` — 작업 공간(문항)과 원래 경로마다
// 다른 키가 된다. 원래 이름은 exam_agent_artifacts.sandbox_path 에 남아 화면과 채점에 쓴다.
//
// 순수 모듈 — E2B SDK 를 끌어오지 않는다. 채점 함수(ai-grade)도 이걸 쓰므로
// sandbox.ts(=E2B) 를 import 하지 않게 작업 폴더 상수를 여기에 둔다.

/** 응시자 작업 디렉터리. sandbox.ts 가 이 값을 그대로 내보낸다 */
export const WORK_DIR = "/home/user/work";

/** 작업 폴더 기준 상대 경로 */
export function relativeWorkPath(sandboxPath: string): string {
  const p = String(sandboxPath ?? "");
  return p.startsWith(`${WORK_DIR}/`) ? p.slice(WORK_DIR.length + 1) : p.replace(/^\/+/, "");
}

/**
 * 제출 파일의 저장소 키.
 * @param sessionId     응시 세션 — 버킷 정책이 첫 폴더를 세션으로 본다(0017)
 * @param workspaceKey  작업 공간 구분(문항 id, 시험 전체용이면 작업 공간 id)
 * @param relPath       작업 폴더 기준 상대 경로
 * @param pathHash      relPath 의 해시(앞 12자 이상) — 한글 이름이 `_` 로 바뀌어도 키가 겹치지 않게
 */
export function submittedStorageKey(sessionId: string, workspaceKey: string, relPath: string, pathHash: string): string {
  const base = relPath.split("/").pop() || "file";
  const safe = base.replace(/[^\w.-]/g, "_").replace(/_+/g, "_").slice(-80);
  const ws = String(workspaceKey).replace(/[^\w-]/g, "_");
  return `${sessionId}/agent/${ws}/${pathHash.slice(0, 12)}-${safe}`;
}

/** 채점관·리포트에 보일 파일 이름 — 응시자가 만든 원래 경로(한글 그대로) */
export function artifactLabel(sandboxPath: string | null | undefined, storagePath?: string | null): string {
  if (sandboxPath) return relativeWorkPath(sandboxPath);
  return String(storagePath ?? "").split("/").pop() ?? "";
}
