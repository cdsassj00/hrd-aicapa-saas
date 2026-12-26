// 응시자 1인 리포트 계산 — 화면과 분리한 순수 모듈 (테스트 가능, 이식성 §8)

import { circledLabel, gradeMc } from './mcAnswer';

export interface ReportQuestion {
  id: string;
  points: number;        // 배점 (exam_questions.points_override 우선)
  score: number | null;  // 획득 점수 (미채점 null)
}

export interface QuestionCompetency { question_id: string; competency_id: string; weight: number }
export interface CompetencyInfo { id: string; name: string; code: string; parent_id: string | null; sort_order: number }

export interface CompetencyScore {
  id: string;
  name: string;
  code: string;
  earned: number;
  possible: number;
  percent: number;       // 0~100
  questionCount: number;
}

/** 문항 → 역량 매핑으로 역량별 득점률. 하위 역량은 상위 역량으로 합산한다. */
export function competencyScores(
  questions: ReportQuestion[],
  links: QuestionCompetency[],
  comps: CompetencyInfo[],
): CompetencyScore[] {
  const byId = new Map(comps.map(c => [c.id, c]));
  const topOf = (id: string): CompetencyInfo | undefined => {
    let c = byId.get(id);
    const seen = new Set<string>();
    while (c?.parent_id && byId.has(c.parent_id) && !seen.has(c.id)) {
      seen.add(c.id);
      c = byId.get(c.parent_id);
    }
    return c;
  };
  const qById = new Map(questions.map(q => [q.id, q]));
  const acc = new Map<string, { earned: number; possible: number; qs: Set<string> }>();
  for (const l of links) {
    const q = qById.get(l.question_id);
    const top = topOf(l.competency_id);
    if (!q || !top || q.points <= 0) continue;
    const w = l.weight > 0 ? l.weight : 1;
    const a = acc.get(top.id) ?? { earned: 0, possible: 0, qs: new Set<string>() };
    a.possible += q.points * w;
    a.earned += (q.score ?? 0) * w;
    a.qs.add(q.id);
    acc.set(top.id, a);
  }
  return [...acc.entries()]
    .map(([id, a]) => {
      const c = byId.get(id)!;
      return {
        id, name: c.name, code: c.code,
        earned: a.earned, possible: a.possible,
        percent: a.possible > 0 ? Math.round((a.earned / a.possible) * 1000) / 10 : 0,
        questionCount: a.qs.size,
        _sort: c.sort_order,
      };
    })
    .sort((x, y) => x._sort - y._sort || x.code.localeCompare(y.code))
    .map(({ _sort, ...rest }) => rest);
}

/** 문항 점수. 채점이 끝난 응시에서 응답하지 않은 문항은 "미채점"이 아니라 0점이다. */
export function rowScore(score: number | string | null | undefined, answered: boolean, graded: boolean): number | null {
  if (score != null) return Number(score);
  return graded && !answered ? 0 : null;
}

/** 레이더 축 이름 — 되풀이되는 "역량"을 떼고, 9자가 넘으면 가운데에 가까운 띄어쓰기·가운뎃점에서 두 줄로 나눈다. */
export function axisLabelLines(full: string): string[] {
  const name = full.replace(/ 역량$/, '');
  if (name.length <= 9) return [name];
  const cuts = [...name].map((ch, i) => (ch === ' ' || ch === '·' ? i : -1)).filter((i) => i > 0);
  if (cuts.length === 0) return [name];
  const cut = cuts.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
  return [name.slice(0, name[cut] === '·' ? cut + 1 : cut).trim(), name.slice(cut + 1).trim()];
}

/** 같은 회차 응시자 중 상위 몇 %인지 (1 = 최상위). 점수 없는 응시자는 제외. */
export function cohortStats(myScore: number | null, scores: number[]) {
  const valid = scores.filter(s => Number.isFinite(s));
  const n = valid.length;
  if (myScore == null || n === 0) return { n, avg: null as number | null, rank: null as number | null, topPercent: null as number | null };
  const avg = Math.round((valid.reduce((a, b) => a + b, 0) / n) * 10) / 10;
  const rank = valid.filter(s => s > myScore).length + 1;
  const topPercent = Math.max(1, Math.round((rank / n) * 100));
  return { n, avg, rank, topPercent };
}

/** 강점·보완점: 득점률 상위/하위 (역량이 2개 이상일 때만 의미가 있다). */
export function strengthsAndGaps(scores: CompetencyScore[], k = 2) {
  if (scores.length < 2) return { strengths: [] as CompetencyScore[], gaps: [] as CompetencyScore[] };
  const sorted = [...scores].sort((a, b) => b.percent - a.percent);
  const take = Math.min(k, Math.floor(sorted.length / 2));
  return { strengths: sorted.slice(0, take), gaps: sorted.slice(-take).reverse() };
}

/** 문항 본문 첫 줄을 제목으로 (마크다운 기호 제거, 60자). */
export function questionTitle(content: string | null | undefined, fallback: string) {
  const line = (content ?? '').split('\n')
    .map(s => s.replace(/^[#>*\-\s]+/, '')
      // 줄 안의 강조·코드·링크 기호도 걷어 낸다 — 리포트·통계에 "**가장 먼저**" 처럼 보이던 문제
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '')
      .trim())
    .find(Boolean);
  if (!line) return fallback;
  return line.length > 60 ? line.slice(0, 60) + '…' : line;
}

export interface McReportLine {
  chosen: string | null;   // '②'. 선택지에서 못 찾으면 원문, 미응답이면 null
  correct: string | null;  // '③'. 정답을 알 수 없으면 null
  isCorrect: boolean;
}

/** 리포트 문항별 표의 객관식 한 줄. 선택지가 없는 문항이면 undefined */
/** 채점된 답안이면 정오는 저장된 점수를 따른다(채점관이 고친 점수가 리포트와 어긋나지 않게). 미채점이면 정답표로 계산 */
export function mcReportLine(answerKey: unknown, content: string | null | undefined, storedScore?: number | null): McReportLine | undefined {
  const key = (answerKey ?? {}) as { options?: unknown; correct_answer?: unknown };
  if (!Array.isArray(key.options) || key.options.length === 0) return undefined;
  const g = gradeMc(key.options, key.correct_answer, content);
  const raw = (content ?? '').trim();
  return {
    chosen: g.chosenIndex >= 0 ? circledLabel(g.chosenIndex) : raw || null,
    correct: g.correctIndex >= 0 ? circledLabel(g.correctIndex) : g.correctLabel.trim() || null,
    isCorrect: storedScore != null && Number.isFinite(storedScore) ? storedScore > 0 : g.isCorrect,
  };
}

/** '선택 ② · 정답 ③ ✗' / '선택 ② · 정답 ✓' / '미응답 · 정답 ③' — 인쇄해도 읽히게 글자로만 */
export function mcLineText({ chosen, correct, isCorrect }: McReportLine): string {
  if (chosen && isCorrect) return `선택 ${chosen} · 정답 ✓`;
  const head = chosen ? `선택 ${chosen}` : '미응답';
  return `${head}${correct ? ` · 정답 ${correct}` : ''}${chosen ? ' ✗' : ''}`;
}
