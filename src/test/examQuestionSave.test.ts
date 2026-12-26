import { describe, expect, it } from 'vitest';
import { pickerVisible, planExamQuestionSave } from '@/lib/examQuestionSave';

describe('pickerVisible', () => {
  const none = new Set<string>();
  it('활성 문항은 모두에게 보인다', () => {
    expect(pickerVisible({ id: 'a', is_active: true }, { isPlatformAdmin: false, assignedIds: none })).toBe(true);
    expect(pickerVisible({ id: 'a' }, { isPlatformAdmin: false, assignedIds: none })).toBe(true);
  });
  it('비활성은 고객사에 숨기고, 플랫폼 관리자·이미 배정된 경우만 보인다', () => {
    expect(pickerVisible({ id: 'x', is_active: false }, { isPlatformAdmin: false, assignedIds: none })).toBe(false);
    expect(pickerVisible({ id: 'x', is_active: false }, { isPlatformAdmin: true, assignedIds: none })).toBe(true);
    expect(pickerVisible({ id: 'x', is_active: false }, { isPlatformAdmin: false, assignedIds: new Set(['x']) })).toBe(true);
  });
});

describe('planExamQuestionSave', () => {
  it('유지 문항은 다시 넣지 않고 순서만 바꾼다', () => {
    const plan = planExamQuestionSave(['a', 'b', 'c'], ['c', 'a', 'd']);
    expect(plan.remove).toEqual(['b']);
    expect(plan.insert).toEqual([{ question_id: 'd', order_num: 3 }]);
    expect(plan.reorder).toEqual([{ question_id: 'c', order_num: 1 }, { question_id: 'a', order_num: 2 }]);
    expect(plan.insert.map(i => i.question_id)).not.toContain('a');
  });
  it('변화 없음', () => {
    expect(planExamQuestionSave(['a', 'b'], ['a', 'b'])).toEqual({ remove: [], insert: [], reorder: [] });
  });
});
