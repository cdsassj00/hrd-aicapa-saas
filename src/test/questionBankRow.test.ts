import { describe, expect, it } from 'vitest';
import { normalizeQuestion } from '@/lib/questionBankRow';
import { toCompositionItem } from '@/lib/questionComposition';

const link = (code: string, weight: number, name = code) => ({ weight, competencies: { code, name } });
const base = { id: 'q1', type: 'essay', points: 10, difficulty: 'medium', content: 'x' };

describe('normalizeQuestion', () => {
  it('CAP.E 연결만 있어도 축이 판단·검증이고 태그에 들어간다', () => {
    const n = normalizeQuestion({ ...base, answer_key: {}, question_competencies: [link('CAP.E', 1, '비판적 검증 역량')] });
    expect(toCompositionItem(n).axis).toBe('judgment');
    expect(n.viewTags).toContain('판단·검증');
  });

  it('연결도 meta 도 없으면 축 없음', () => {
    const n = normalizeQuestion({ ...base, answer_key: null, question_competencies: [] });
    expect(toCompositionItem(n).axis).toBeNull();
    expect(n.viewTags).toEqual([]);
  });

  it('competencyCodes 는 가중치 높은 순', () => {
    const n = normalizeQuestion({ ...base, answer_key: {}, question_competencies: [link('CAP.A', 1), link('CAP.B', 3)] });
    expect(n.competencyCodes).toEqual(['CAP.B', 'CAP.A']);
  });
});
