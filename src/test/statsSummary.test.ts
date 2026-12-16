import { describe, it, expect } from 'vitest';
import { summarize, histogram, perExam, questionAverages, competencyAverages, levelOf } from '@/lib/statsSummary';

const exams = [
  { id: 'e1', title: '1차', pass_score: 70 },
  { id: 'e2', title: '2차', pass_score: 60, is_test_mode: true },
];
const sessions = [
  { id: 's1', exam_id: 'e1', status: 'passed', score_total: 80 },
  { id: 's2', exam_id: 'e1', status: 'failed', score_total: 55 },
  { id: 's3', exam_id: 'e1', status: 'submitted', score_total: null },
  { id: 's4', exam_id: 'e1', status: 'in_progress', score_total: null },
  { id: 's5', exam_id: 'e2', status: 'submitted', score_total: 60 },
];

describe('summarize', () => {
  it('응시·제출·채점·대기와 기준 충족을 회차 기준점으로 센다', () => {
    const s = summarize(sessions, exams);
    expect(s).toMatchObject({ applicants: 5, submitted: 4, graded: 3, pending: 1, passCount: 2 });
    expect(s.avg).toBe(65);
    expect(s.median).toBe(60);
    expect(s.passRate).toBe(67);
  });
  it('채점된 세션이 없으면 평균·충족률은 null', () => {
    const s = summarize([{ id: 'x', exam_id: 'e1', status: 'waiting', score_total: null }], exams);
    expect(s.avg).toBeNull();
    expect(s.passRate).toBeNull();
  });
});

describe('histogram', () => {
  it('10점 칸, 100점은 마지막 칸, 범위 밖은 잘라 넣는다', () => {
    const h = histogram([0, 9, 10, 99, 100, 105, -3]);
    expect(h).toHaveLength(10);
    expect(h[0].count).toBe(3);
    expect(h[1].count).toBe(1);
    expect(h[9]).toMatchObject({ label: '90–100', count: 3 });
  });
});

describe('perExam', () => {
  it('응시가 있는 회차만, 응시 많은 순', () => {
    const rows = perExam(sessions, [...exams, { id: 'e3', title: '빈 회차', pass_score: 70 }]);
    expect(rows.map(r => r.id)).toEqual(['e1', 'e2']);
    expect(rows[1].is_test_mode).toBe(true);
    expect(rows[0].passRate).toBe(50);
  });
});

describe('questionAverages', () => {
  it('채점된 세션의 점수만 평균', () => {
    const eqs = [
      { exam_id: 'e1', question_id: 'q1', points: 10, order: 1, title: 'A' },
      { exam_id: 'e1', question_id: 'q2', points: 0, order: 2, title: '배점 없음' },
    ];
    const answers = [
      { session_id: 's1', question_id: 'q1', score: 10 },
      { session_id: 's2', question_id: 'q1', score: 5 },
      { session_id: 's3', question_id: 'q1', score: 0 }, // 미채점 세션 → 제외
    ];
    const r = questionAverages(eqs, answers, new Set(['s1', 's2']));
    expect(r).toEqual([{ id: 'q1', order: 1, title: 'A', points: 10, percent: 75, n: 2 }]);
  });
});

describe('competencyAverages', () => {
  it('세션별 역량 득점률(하위→상위 합산)의 평균', () => {
    const eqs = [
      { exam_id: 'e1', question_id: 'q1', points: 10, order: 1, title: 'A' },
      { exam_id: 'e1', question_id: 'q2', points: 10, order: 2, title: 'B' },
    ];
    const answers = [
      { session_id: 's1', question_id: 'q1', score: 10 },
      { session_id: 's1', question_id: 'q2', score: 5 },
      { session_id: 's2', question_id: 'q1', score: 0 },
    ];
    const comps = [
      { id: 'c1', name: '문제 정의', code: 'C1', parent_id: null, sort_order: 1 },
      { id: 'c1a', name: '하위', code: 'C1a', parent_id: 'c1', sort_order: 1 },
      { id: 'c2', name: '검증', code: 'C2', parent_id: null, sort_order: 2 },
    ];
    const links = [
      { question_id: 'q1', competency_id: 'c1a', weight: 1 },
      { question_id: 'q2', competency_id: 'c2', weight: 1 },
    ];
    const r = competencyAverages(sessions.slice(0, 3), eqs, answers, links, comps);
    expect(r).toEqual([
      { id: 'c1', name: '문제 정의', code: 'C1', avg: 50, n: 2 },
      { id: 'c2', name: '검증', code: 'C2', avg: 25, n: 2 },
    ]);
  });
});

describe('levelOf', () => {
  it('80 이상 우수, 60 이상 보통, 그 아래 보완 필요', () => {
    expect(levelOf(80).label).toBe('우수');
    expect(levelOf(60).label).toBe('보통');
    expect(levelOf(59.9).label).toBe('보완 필요');
  });
});
