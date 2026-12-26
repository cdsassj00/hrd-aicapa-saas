// 응시 답안의 브라우저 임시 보관함.
//
// 답안은 입력이 멈추고 2~3초 뒤 서버로 간다. 그 사이 창이 닫히거나 브라우저가 죽으면 마지막 글이 사라졌다
// (2026-12 E2E 에서 확인). 그래서 입력하는 즉시 여기에 적어 두고, 서버에 저장되면 지운다.
// 남아 있는 것은 30초마다·창을 떠날 때·다시 들어왔을 때 보낸다.
export interface AnswerDraft {
  kind: 'text' | 'slot';
  session_id: string;
  question_id: string;
  content: string;
  slot_values?: Record<string, string>;
  submitted_at: string;
}
type SavedAt = { question_id: string; submitted_at?: string | null };

const MAX = 200;
const keyOf = (sessionId: string) => `pendingAnswers_${sessionId}`;
const same = (a: AnswerDraft, b: AnswerDraft) =>
  a.kind === b.kind && a.question_id === b.question_id && a.content === b.content &&
  JSON.stringify(a.slot_values ?? null) === JSON.stringify(b.slot_values ?? null);

export function textDraft(sessionId: string, questionId: string, content: string): AnswerDraft {
  return { kind: 'text', session_id: sessionId, question_id: questionId, content, submitted_at: new Date().toISOString() };
}
export function slotDraft(sessionId: string, questionId: string, slots: Record<string, string>): AnswerDraft {
  return { kind: 'slot', session_id: sessionId, question_id: questionId, content: '', slot_values: slots, submitted_at: new Date().toISOString() };
}

export function readDrafts(sessionId: string): AnswerDraft[] {
  try {
    const list = JSON.parse(localStorage.getItem(keyOf(sessionId)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function write(sessionId: string, list: AnswerDraft[]) {
  try {
    if (list.length === 0) localStorage.removeItem(keyOf(sessionId));
    else localStorage.setItem(keyOf(sessionId), JSON.stringify(list.slice(-MAX)));
    return true;
  } catch { return false; } // 저장소가 막혔거나 가득 참 — 서버 저장은 그대로 진행
}

/** 같은 문항의 이전 임시본을 바꿔 넣는다. 보관하지 못하면 false. */
export function putDraft(d: AnswerDraft): boolean {
  return write(d.session_id, [...readDrafts(d.session_id).filter((x) => x.kind !== d.kind || x.question_id !== d.question_id), d]);
}

/** 서버에 저장된 내용이 임시본과 같을 때만 지운다 — 저장하는 사이 더 쓴 글은 남긴다. */
export function dropDraft(d: AnswerDraft) {
  const list = readDrafts(d.session_id);
  const next = list.filter((x) => !same(x, d));
  if (next.length !== list.length) write(d.session_id, next);
}

/** answers 표에 넣을 행 */
export function draftRow({ session_id, question_id, content, slot_values, submitted_at }: AnswerDraft) {
  return { session_id, question_id, content, submitted_at, ...(slot_values ? { slot_values } : {}) };
}

/** 제출이 끝나면 비운다 — 여러 사람이 쓰는 PC 에 답안을 남기지 않는다. */
export const clearDrafts = (sessionId: string) => { write(sessionId, []); };

/** 다시 들어왔을 때 화면에 되살릴 임시본 — 서버에 저장된 답보다 나중에 쓴 것만. */
export function newerDrafts(drafts: AnswerDraft[], saved: SavedAt[]): AnswerDraft[] {
  const at = new Map(saved.map((s) => [s.question_id, s.submitted_at ? Date.parse(s.submitted_at) : 0]));
  return drafts.filter((d) => Date.parse(d.submitted_at) >= (at.get(d.question_id) ?? 0));
}
