// 조직 통계 계산 — 화면과 분리한 순수 모듈 (테스트 가능, 이식성 §8)
//
// 통계는 "회차(시험)" 단위다. AI 챔피언 시절의 그린·블루·블랙 등급·인증서 통계는 쓰지 않는다.
// 합격 여부는 세션 상태가 아니라 점수와 그 회차 기준점(pass_score)으로 판단한다(응시자 리포트와 같은 기준).
import { competencyScores, type CompetencyInfo, type QuestionCompetency } from './candidateReport';

export interface StatExam { id: string; title: string; pass_score: number | null; is_test_mode?: boolean | null }
export interface StatSession { id: string; exam_id: string; status: string; score_total: number | null }
export interface StatAnswer { session_id: string; question_id: string; score: number | null }
export interface StatExamQuestion { exam_id: string; question_id: string; points: number; order: number; title: string }

const SUBMITTED = new Set(['submitted', 'passed', 'failed']);
export const isSubmitted = (s: StatSession) => SUBMITTED.has(s.status);
export const isGraded = (s: StatSession) => s.score_total != null && Number.isFinite(Number(s.score_total));

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface Summary {
  applicants: number;   // 응시 세션 수(대기 포함)
  submitted: number;    // 제출 완료
  graded: number;       // 점수 확정(채점 완료)
  pending: number;      // 제출했지만 아직 점수 없음
  avg: number | null;
  median: number | null;
  passCount: number;
  passRate: number | null; // 채점 완료 중 기준 충족 비율(%)
}

export function summarize(sessions: StatSession[], exams: StatExam[]): Summary {
  const pass = new Map(exams.map(e => [e.id, Number(e.pass_score ?? 0)]));
  const graded = sessions.filter(isGraded);
  const scores = graded.map(s => Number(s.score_total)).sort((a, b) => a - b);
  const n = scores.length;
  const passCount = graded.filter(s => Number(s.score_total) >= (pass.get(s.exam_id) ?? 0)).length;
  const median = n === 0 ? null : n % 2 ? scores[(n - 1) / 2] : (scores[n / 2 - 1] + scores[n / 2]) / 2;
  const submitted = sessions.filter(isSubmitted).length;
  return {
    applicants: sessions.length,
    submitted,
    graded: n,
    pending: sessions.filter(s => isSubmitted(s) && !isGraded(s)).length,
    avg: n ? round1(scores.reduce((a, b) => a + b, 0) / n) : null,
    median: median == null ? null : round1(median),
    passCount,
    passRate: n ? Math.round((passCount / n) * 100) : null,
  };
}

export interface Bucket { label: string; from: number; to: number; count: number }

/** 0~100점 10점 단위 분포. 100점은 마지막 칸(90~100)에 넣는다. */
export function histogram(scores: number[], step = 10): Bucket[] {
  const buckets: Bucket[] = [];
  for (let from = 0; from < 100; from += step) {
    const to = Math.min(100, from + step);
    buckets.push({ label: to === 100 ? `${from}–100` : `${from}–${to - 1}`, from, to, count: 0 });
  }
  for (const raw of scores) {
    if (!Number.isFinite(raw)) continue;
    const s = Math.max(0, Math.min(100, raw));
    const i = Math.min(buckets.length - 1, Math.floor(s / step));
    buckets[i].count++;
  }
  return buckets;
}

export interface ExamRow extends Summary { id: string; title: string; pass_score: number; is_test_mode: boolean }

/** 회차별 현황(응시가 있는 회차만, 응시 많은 순) */
export function perExam(sessions: StatSession[], exams: StatExam[]): ExamRow[] {
  return exams
    .map(e => {
      const own = sessions.filter(s => s.exam_id === e.id);
      return { id: e.id, title: e.title, pass_score: Number(e.pass_score ?? 0), is_test_mode: !!e.is_test_mode, ...summarize(own, [e]) };
    })
    .filter(r => r.applicants > 0)
    .sort((a, b) => b.applicants - a.applicants || a.title.localeCompare(b.title));
}

export interface QuestionAvg { id: string; order: number; title: string; points: number; percent: number; n: number }

/** 문항별 평균 득점률 — 채점된 답안만 센다. 한 회차의 문항 구성 기준. */
export function questionAverages(eqs: StatExamQuestion[], answers: StatAnswer[], gradedSessionIds: Set<string>): QuestionAvg[] {
  return eqs
    .filter(q => q.points > 0)
    .map(q => {
      const own = answers.filter(a => a.question_id === q.question_id && a.score != null && gradedSessionIds.has(a.session_id));
      const total = own.reduce((s, a) => s + Number(a.score), 0);
      return {
        id: q.question_id, order: q.order, title: q.title, points: q.points,
        percent: own.length ? round1((total / (own.length * q.points)) * 100) : 0,
        n: own.length,
      };
    })
    .sort((a, b) => a.order - b.order);
}

export interface CompetencyAvg { id: string; name: string; code: string; avg: number; n: number }

/**
 * 역량별 평균 득점률 — 채점 완료 세션마다 응시자 리포트와 같은 방식으로 역량 득점률을 구한 뒤 평균.
 * 응시자마다 문항 구성이 같아도 미응답(0점)이 섞일 수 있으므로 세션 단위 평균이 리포트와 어긋나지 않는다.
 */
export function competencyAverages(
  sessions: StatSession[],
  eqs: StatExamQuestion[],
  answers: StatAnswer[],
  links: QuestionCompetency[],
  comps: CompetencyInfo[],
): CompetencyAvg[] {
  const acc = new Map<string, { name: string; code: string; sum: number; n: number; order: number }>();
  const order = new Map(comps.map(c => [c.id, c.sort_order]));
  for (const s of sessions.filter(isGraded)) {
    const qs = eqs
      .filter(q => q.exam_id === s.exam_id)
      .map(q => {
        const a = answers.find(x => x.session_id === s.id && x.question_id === q.question_id);
        return { id: q.question_id, points: q.points, score: a?.score != null ? Number(a.score) : null };
      });
    for (const c of competencyScores(qs, links, comps)) {
      const a = acc.get(c.id) ?? { name: c.name, code: c.code, sum: 0, n: 0, order: order.get(c.id) ?? 0 };
      a.sum += c.percent;
      a.n += 1;
      acc.set(c.id, a);
    }
  }
  return [...acc.entries()]
    .sort((x, y) => x[1].order - y[1].order || x[1].code.localeCompare(y[1].code))
    .map(([id, a]) => ({ id, name: a.name, code: a.code, avg: round1(a.sum / a.n), n: a.n }));
}

/** 득점률 수준 — 리포트·통계에서 같은 말로 부른다 */
export function levelOf(percent: number): { label: string; tone: 'high' | 'mid' | 'low' } {
  if (percent >= 80) return { label: '우수', tone: 'high' };
  if (percent >= 60) return { label: '보통', tone: 'mid' };
  return { label: '보완 필요', tone: 'low' };
}
