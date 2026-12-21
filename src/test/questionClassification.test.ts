import { describe, expect, it } from 'vitest';
import { buildQuestionWrite, classificationMeta, validateClassification, syncQuestionCompetencies, editorQuestionFromRow } from '@/lib/questionClassification';

const base = { type: 'multiple_choice', content: '지문', difficulty: 'easy' as const, max_score: 10,
  options: [{ id: 'a', text: '보기', is_correct: true }], correct_answer: 'x', tags: ['민간'],
  competencyCodes: ['CAP.E' as const], sector: 'private' as const };

// from(table) 체인(select/eq/in/not/delete/upsert)을 기록하는 작은 가짜 클라이언트.
function fakeClient(calls: unknown[], competencyRows: { id: string; code: string }[]) {
  const chain = (table: string, op: string, payload?: unknown) => {
    const c: any = {
      eq: (...a: unknown[]) => { calls.push([table, op, 'eq', ...a]); return c; },
      is: (...a: unknown[]) => { calls.push([table, op, 'is', ...a]); return c; },
      in: (...a: unknown[]) => { calls.push([table, op, 'in', ...a]); return c; },
      not: (...a: unknown[]) => { calls.push([table, op, 'not', ...a]); return c; },
      then: (res: (v: unknown) => void) =>
        res({ data: table === 'competencies' ? competencyRows : null, error: null }),
    };
    if (payload !== undefined) calls.push([op, payload]);
    return c;
  };
  return {
    from: (table: string) => ({
      select: () => chain(table, 'select'),
      delete: () => chain(table, 'delete'),
      upsert: (rows: unknown) => chain(table, 'upsert', rows),
    }),
  };
}

describe('buildQuestionWrite', () => {
  it('DB 형태로 접고 기존 meta·옛 칸을 지키며 분야를 덮어쓴다', () => {
    const w = buildQuestionWrite(base, { category: '데이터분석', meta: { sector: 'common', trap_types: ['overclaim'] } });
    expect(w).toMatchObject({ type: 'multiple_choice', points: 10, difficulty: 'easy' });
    expect(w.answer_key).toMatchObject({ category: '데이터분석', tags: ['민간'], correct_answer: null,
      meta: { sector: 'private', trap_types: ['overclaim'] } });
    expect(w.answer_key.options).toEqual(base.options);
    expect(w).not.toHaveProperty('max_score');
    expect(w).not.toHaveProperty('category');
  });
  it('단답형이 아니면 correct_answer 는 null, 객관식이 아니면 options 는 null', () => {
    const w = buildQuestionWrite({ ...base, type: 'essay' }, null);
    expect(w.answer_key.options).toBeNull();
    expect(w.answer_key.correct_answer).toBeNull();
  });
});

it('validateClassification', () => {
  expect(validateClassification({ competencyCodes: [], sector: 'common' })).toBe('주 역량을 고르세요');
  expect(validateClassification({ competencyCodes: ['CAP.A'], sector: 'edu' })).toBe('분야를 고르세요');
  expect(validateClassification({ competencyCodes: ['CAP.A'], sector: 'common' })).toBeNull();
});

it('classificationMeta 는 유효한 값만', () => {
  expect(classificationMeta({ tags: ['공공'], trap_types: ['overclaim', 'nope'], judgment_points: ['stop_scope', 'zz'], card: 'IMP-1' }))
    .toEqual({ sector: 'public', trap_types: ['overclaim'], judgment_points: ['stop_scope'], card: 'IMP-1' });
  expect(classificationMeta({})).toEqual({ sector: 'common' });
});

describe('syncQuestionCompetencies', () => {
  it('다른 연결은 지우고 가중치 1·0.5 로 upsert', async () => {
    const calls: unknown[] = [];
    const client = fakeClient(calls, [{ id: 'c-e', code: 'CAP.E' }, { id: 'c-f', code: 'CAP.F' }]);
    const r = await syncQuestionCompetencies(client as never, 'q1', ['CAP.E', 'CAP.F']);
    expect(r.error).toBeNull();
    expect(calls).toContainEqual(['upsert', [
      { question_id: 'q1', competency_id: 'c-e', weight: 1 },
      { question_id: 'q1', competency_id: 'c-f', weight: 0.5 },
    ]]);
    expect(calls.some((c) => Array.isArray(c) && c[1] === 'delete' && c[2] === 'not')).toBe(true);
    expect(calls).toContainEqual(['competencies', 'select', 'is', 'competency_frameworks.org_id', null]);
  });
  it('코드가 비면 이 문항의 연결을 모두 지운다', async () => {
    const calls: unknown[] = [];
    const r = await syncQuestionCompetencies(fakeClient(calls, []) as never, 'q1', []);
    expect(r.error).toBeNull();
    expect(calls.some((c) => Array.isArray(c) && c[0] === 'question_competencies' && c[1] === 'delete')).toBe(true);
    expect(calls.some((c) => Array.isArray(c) && c[0] === 'upsert')).toBe(false);
  });
  it('던지지 않고 오류 문자열을 돌려준다', async () => {
    const r = await syncQuestionCompetencies({ from: () => { throw new Error('boom'); } } as never, 'q1', ['CAP.A']);
    expect(r.error).toBe('boom');
  });
});

it('editorQuestionFromRow: DB 행 → 편집 형태', () => {
  const e = editorQuestionFromRow({
    id: 'q1', type: 'multiple_choice', content: 'c', points: 7,
    answer_key: { options: [{ id: 'a' }], tags: ['t'], meta: { sector: 'public' } },
    question_competencies: [
      { weight: 0.5, competencies: { code: 'CAP.F' } },
      { weight: 1, competencies: { code: 'CAP.E' } },
      { weight: 2, competencies: { code: 'GEN' } },
    ],
  });
  expect(e).toMatchObject({ max_score: 7, options: [{ id: 'a' }], tags: ['t'], sector: 'public', competencyCodes: ['CAP.E', 'CAP.F'] });
  expect(e).not.toHaveProperty('question_competencies');
});
