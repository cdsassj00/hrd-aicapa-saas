import { describe, expect, it } from 'vitest';
import { toCompositionItem, summarizeComposition } from '@/lib/questionComposition';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'q1', type: 'multiple_choice', points: 10, difficulty: 'easy',
  answer_key: { meta: { sector: 'common' } },
  question_competencies: [{ weight: 1, competencies: { code: 'CAP.E', name: '비판적 검증 역량' } }],
  ...over,
});

describe('toCompositionItem', () => {
  it('DB 행에서 축·분야·배점을 읽는다', () => {
    expect(toCompositionItem(row())).toMatchObject({ id: 'q1', points: 10, axis: 'judgment', sector: 'common', judgmentPoints: [], card: null });
  });
  it('펼친 행(max_score)도 읽는다', () => {
    expect(toCompositionItem({ ...row(), points: undefined, max_score: 7 }).points).toBe(7);
  });
  it('meta·역량이 없는 고객사 문항은 축·분야 null', () => {
    expect(toCompositionItem({ id: 'o1', type: 'essay', points: 5, difficulty: 'medium', answer_key: { category: '데이터분석' } }))
      .toMatchObject({ axis: null, sector: null });
  });
  it('모르는 판단 지점 코드는 버린다', () => {
    const item = toCompositionItem(row({ answer_key: { meta: { sector: 'public', judgment_points: ['source_check', 'xx'], card: 'CTX-1' } } }));
    expect(item.judgmentPoints).toEqual(['source_check']);
    expect(item.card).toBe('CTX-1');
  });
  it('난이도가 없거나 모르는 값이면 medium', () => {
    expect(toCompositionItem(row({ difficulty: undefined })).difficulty).toBe('medium');
    expect(toCompositionItem(row({ difficulty: 'expert' })).difficulty).toBe('medium');
  });
  it('answer_key·question_competencies가 없어도 던지지 않는다', () => {
    expect(toCompositionItem({ id: 'z', type: 'essay' })).toMatchObject({ points: 0, axis: null, sector: null, judgmentPoints: [], card: null });
  });
});

describe('summarizeComposition', () => {
  it('빈 선택: 0과 경고 없음', () => {
    const s = summarizeComposition([]);
    expect(s.count).toBe(0);
    expect(s.totalPoints).toBe(0);
    expect(s.warnings).toEqual([]);
    expect(s.byAxis.context).toEqual({ count: 0, points: 0 });
  });
  it('유형·축·분야·난이도·판단 지점을 센다', () => {
    const items = [
      toCompositionItem(row()),
      toCompositionItem(row({ id: 'q2', type: 'work_based', points: 30, difficulty: 'hard',
        answer_key: { meta: { sector: 'public', judgment_points: ['responsibility'] } },
        question_competencies: [{ weight: 1, competencies: { code: 'CAP.F' } }] })),
    ];
    const s = summarizeComposition(items);
    expect(s).toMatchObject({ count: 2, totalPoints: 40, byType: { multiple_choice: 1, work_based: 1 },
      bySector: { common: 1, public: 1, private: 0 }, byDifficulty: { easy: 1, medium: 0, hard: 1 }, unclassified: 0 });
    expect(s.byAxis.judgment).toEqual({ count: 1, points: 10 });
    expect(s.byAxis.improvement).toEqual({ count: 1, points: 30 });
    expect(s.byJudgmentPoint.responsibility).toBe(1);
    expect(s.byJudgmentPoint.source_check).toBe(0);
    expect(s.warnings[0]).toEqual({ kind: 'empty_axis', axes: ['context', 'execution', 'completion'] });
  });
  it('미분류·카드 중복 경고', () => {
    const a = toCompositionItem(row({ id: 'a', answer_key: { meta: { sector: 'common', card: 'CTX-1' } } }));
    const b = toCompositionItem(row({ id: 'b', answer_key: { meta: { sector: 'private', card: 'CTX-1' } } }));
    const c = toCompositionItem({ id: 'c', type: 'essay', points: 0, difficulty: 'medium', answer_key: {} });
    const s = summarizeComposition([a, b, c]);
    expect(s.unclassified).toBe(1);
    expect(s.warnings).toContainEqual({ kind: 'unclassified', count: 1 });
    expect(s.warnings).toContainEqual({ kind: 'duplicate_card', cards: ['CTX-1'] });
  });
});
