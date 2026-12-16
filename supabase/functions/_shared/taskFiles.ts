// 작업 폴더의 "과제 자료"와 응시자가 만든 파일을 가른다.
//
// 작업 공간을 열 때 시스템이 문항 자료(픽스처·문서)를 작업 폴더에 넣는다. 응시자 눈에는
// 그 파일과 자기가 만든 파일이 한 목록에 섞여 "만든 적 없는 파일"처럼 보였고, 받은 자료를
// 그대로 제출할 수도 있었다. 열 때 찍어 둔 목록(경로·크기·해시)으로 둘을 가른다.
//
// 순수 모듈 — 엣지 함수와 화면이 같이 쓴다(설계문서 §8).

export interface TaskFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface ListedFile {
  path: string;
  name: string;
  bytes: number;
  isDir: boolean;
}

export type MarkedFile = ListedFile & { task_material: boolean };

/** env_snapshot.task_files 에서 안전하게 꺼낸다(옛 작업 공간은 비어 있다) */
export function readTaskFiles(envSnapshot: unknown): TaskFile[] {
  const raw = (envSnapshot as { task_files?: unknown } | null)?.task_files;
  if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is TaskFile =>
    !!t && typeof (t as TaskFile).path === "string" &&
    typeof (t as TaskFile).bytes === "number" && typeof (t as TaskFile).sha256 === "string");
}

/**
 * 목록의 각 파일에 과제 자료 표시를 붙인다. 경로와 크기가 열 때와 같으면 과제 자료로 본다.
 * 응시자가 과제 자료를 고쳐 쓰면(크기가 바뀌면) 자기 작업물로 넘어간다 — 해시까지 보지 않는
 * 것은 목록을 볼 때마다 파일을 다 읽지 않기 위해서다. 제출 시에는 해시로 다시 확인한다.
 */
export function markTaskFiles(files: ListedFile[], taskFiles: TaskFile[]): MarkedFile[] {
  const byPath = new Map(taskFiles.map((t) => [t.path, t]));
  return files.map((f) => {
    const t = byPath.get(f.path);
    return { ...f, task_material: !f.isDir && !!t && t.bytes === f.bytes };
  });
}

/** 제출하려는 파일이 열 때 받은 과제 자료 그대로인가(경로와 해시가 같다) */
export function isUnmodifiedTaskFile(path: string, sha256: string, taskFiles: TaskFile[]): boolean {
  return taskFiles.some((t) => t.path === path && t.sha256 === sha256);
}

/** 작업 공간 첫 안내에 붙일 문장. 과제 자료가 없으면 빈 문자열 */
export function taskFilesNotice(count: number): string {
  return count > 0 ? `과제 자료 ${count}개가 작업 폴더에 준비되어 있습니다.` : "";
}
