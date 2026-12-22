// 객관식 답안 판정 — ai-grade(Deno)와 채점 화면·리포트(Vite)가 함께 쓰는 순수 모듈(설계문서 §8).
//
// 응시 화면(ExamPage)은 객관식 답을 "선택지의 값"(optionValue)으로 저장한다.
// 화면마다 판정이 달라지지 않도록 값·표시·정답 해석을 여기 한 곳에 둔다.

export interface McGrade {
  chosenIndex: number;   // 응시자가 고른 선택지(0부터). 미응답·해석 불가면 -1
  correctIndex: number;  // 정답 선택지(0부터). 알 수 없으면 -1
  isCorrect: boolean;
  correctLabel: string;  // 정답 선택지의 글. 선택지를 못 찾으면 correct_answer 원문
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** 응시 화면이 답안으로 저장하는 값 — ExamPage 의 mcOptions 와 같은 규칙 */
export function optionValue(opt: any, i: number): string {
  if (typeof opt === 'string') return opt;
  return String(opt?.id?.toString() || opt?.value || `${i}`);
}

export function optionText(opt: any, i: number): string {
  if (typeof opt === 'string') return opt;
  return String(opt?.text || opt?.label || `옵션 ${i + 1}`);
}

export function circledLabel(i: number): string {
  return CIRCLED[i] ?? String(i + 1);
}

/** ①~⑤ 또는 A~E 한 글자 → 0부터 센 번호. 아니면 -1 */
function markIndex(s: string): number {
  const circled = CIRCLED.indexOf(s);
  if (circled >= 0 && circled < LETTERS.length) return circled;
  return s.length === 1 ? LETTERS.indexOf(s.toUpperCase()) : -1;
}

const inRange = (i: number, opts: unknown[]) => (i >= 0 && i < opts.length ? i : -1);
const textIndex = (opts: unknown[], s: string) => opts.findIndex((o, i) => optionText(o, i).trim() === s);

/** 저장된 답안 → 고른 선택지 번호. 못 찾으면 -1 */
export function resolveMcChoice(options: unknown, content: string | null | undefined): number {
  const opts = Array.isArray(options) ? options : [];
  const s = String(content ?? '').trim();
  if (!s) return -1;

  const byValue = opts.findIndex((o, i) => optionValue(o, i).trim() === s);
  if (byValue >= 0) return byValue;
  const byText = textIndex(opts, s);
  if (byText >= 0) return byText;
  const mark = markIndex(s);
  if (mark >= 0) return inRange(mark, opts);
  // 숫자는 id 가 하나도 없을 때만 0부터 센 번호로 본다(그때 화면이 저장하는 값).
  // id 가 있는 문항에서 숫자를 번호로 읽으면 "1"…"4" id 에서 오답이 정답이 된다.
  const hasId = opts.some((o: any) => typeof o !== 'string' && !!o?.id?.toString());
  return !hasId && /^\d+$/.test(s) ? inRange(Number(s), opts) : -1;
}

/** 정답 선택지 번호 — is_correct 우선, 없으면 correct_answer(글자 또는 숫자) */
export function resolveMcCorrect(options: unknown, correctAnswer: unknown): number {
  const opts = Array.isArray(options) ? options : [];
  const flagged = opts.findIndex((o: any) => o?.is_correct === true);
  if (flagged >= 0) return flagged;

  if (typeof correctAnswer !== 'string' && typeof correctAnswer !== 'number') return -1;
  const s = String(correctAnswer).trim();
  if (!s) return -1;
  const mark = markIndex(s);
  // 출제자가 적는 숫자는 1부터 센 번호
  const numbered = inRange(mark >= 0 ? mark : /^\d+$/.test(s) ? Number(s) - 1 : -1, opts);
  return numbered >= 0 ? numbered : textIndex(opts, s);
}

export function gradeMc(options: unknown, correctAnswer: unknown, content: string | null | undefined): McGrade {
  const opts = Array.isArray(options) ? options : [];
  const chosenIndex = resolveMcChoice(opts, content);
  const correctIndex = resolveMcCorrect(opts, correctAnswer);

  let isCorrect = chosenIndex >= 0 && chosenIndex === correctIndex;
  if (correctIndex < 0 && typeof correctAnswer === 'string' && correctAnswer.trim()) {
    isCorrect = String(content ?? '').trim() === correctAnswer.trim();
  }

  const correctLabel = correctIndex >= 0 ? optionText(opts[correctIndex], correctIndex) : String(correctAnswer ?? '');
  return { chosenIndex, correctIndex, isCorrect, correctLabel };
}
