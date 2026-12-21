import { describe, expect, it } from 'vitest';
import { buildQuestionWrite, classificationMeta, validateClassification, syncQuestionCompetencies, editorQuestionFromRow } from '@/lib/questionClassification';

const base = { type: 'multiple_choice', content: '지문', difficulty: 'easy' as const, max_score: 10,
  options: [{ id: 'a', text: '보기', is_correct: true }], correct_answer: 'x', tags: ['민간'],
  competencyCodes: ['CAP.E' as const], sector: 'private' as const };

// from(table) 체인(select/eq/is/in/not/delete/upsert)을 기록하는 작은 가짜 클라이언트.
function fakeClient(calls: unknown[][], competencyRows: { id: string; code: string }[]) {
  const chain = (table: string, op: string) => {
    const c: any = {
      eq: (...a: unknown[]) => { calls.push([table, op, 'eq', ...a]); return c; },
      is: (...a: unknown[]) => { calls.push([table, op, 'is', ...a]); return c; },
      in: (...a: unknown[]) => { calls.push([table, op, 'in', ...a]); return c; },
      not: (...a: unknown[]) => { calls.push([table, op, 'not', ...a]); return c; },
      then: (res: (v: unknown) => void) =>
        res({ data: table === 'competencies' ? competencyRows : null, error: null }),
    };
    return c;
  };
  return {
    from: (table: string) => ({
      select: (cols: string) => { calls.push([table, 'select', cols]); return chain(table, 'select'); },
      delete: () => { calls.push([table, 'delete']); return chain(table, 'delete'); },
      upsert: (rows: unknown, opts: unknown) => { calls.push([table, 'upsert', rows, opts]); return chain(table, 'upsert'); },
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
  it('객관식이 아니면 options 는 null, 새 문항의 비단답형 correct_answer 는 null', () => {
    const w = buildQuestionWrite({ ...base, type: 'essay' }, null);
    expect(w.answer_key.options).toBeNull();
    expect(w.answer_key.correct_answer).toBeNull();
    expect(buildQuestionWrite({ ...base, type: 'multiple_choice' }, null).answer_key.correct_answer).toBeNull();
  });
  it('단답형은 편집 값을 쓰고, 그 외 유형은 기존 correct_answer 를 보존한다', () => {
    const ex = { correct_answer: '2' };
    expect(buildQuestionWrite({ ...base, type: 'short_answer', correct_answer: '정답' } as any, ex).answer_key.correct_answer).toBe('정답');
    for (const type of ['multiple_choice', 'essay', 'work_based'] as const) {
      expect(buildQuestionWrite({ ...base, type } as any, ex).answer_key.correct_answer).toBe('2');
    }
  });
});

it('validateClassification', () => {
  expect(validateClassification({ competencyCodes: [], sector: 'common' })).toBe('주 역량을 고르세요');
  expect(validateClassification({ competencyCodes: ['CAP.A'], sector: 'edu' })).toBe('분야를 고르세요');
  expect(validateClassification({ competencyCodes: ['CAP.A'], sector: 'common' })).toBeNull();
});

it('classificationMeta: 프로토타입 키는 함정 유형이 아니다', () => {
  expect(classificationMeta({ trap_types: ['constructor', '__proto__', 'overclaim'] }).trap_types).toEqual(['overclaim']);
});

it('classificationMeta 는 유효한 값만', () => {
  expect(classificationMeta({ tags: ['공공'], trap_types: ['overclaim', 'nope'], judgment_points: ['stop_scope', 'zz'], card: 'IMP-1' }))
    .toEqual({ sector: 'public', trap_types: ['overclaim'], judgment_points: ['stop_scope'], card: 'IMP-1' });
  expect(classificationMeta({})).toEqual({ sector: 'common' });
});

describe('syncQuestionCompetencies', () => {
  const rows2 = [{ id: 'c-e', code: 'CAP.E' }, { id: 'c-f', code: 'CAP.F' }];
  it('조회 → upsert → 나머지 삭제 순서로, 조건을 모두 건다', async () => {
    const calls: unknown[][] = [];
    const r = await syncQuestionCompetencies(fakeClient(calls, rows2) as never, 'q1', ['CAP.E', 'CAP.F', 'CAP.E']);
    expect(r.error).toBeNull();
    expect(calls).toEqual([
      ['competencies', 'select', 'id, code, competency_frameworks!inner(code, org_id)'],
      ['competencies', 'select', 'eq', 'competency_frameworks.code', 'ai-competency-6'],
      ['competencies', 'select', 'is', 'competency_frameworks.org_id', null],
      ['competencies', 'select', 'in', 'code', ['CAP.E', 'CAP.F']],
      ['question_competencies', 'upsert', [
        { question_id: 'q1', competency_id: 'c-e', weight: 1 },
        { question_id: 'q1', competency_id: 'c-f', weight: 0.5 },
      ], { onConflict: 'question_id,competency_id' }],
      ['question_competencies', 'delete'],
      ['question_competencies', 'delete', 'eq', 'question_id', 'q1'],
      ['question_competencies', 'delete', 'not', 'competency_id', 'in', '(c-e,c-f)'],
    ]);
  });
  it('코드가 비면 이 문항의 연결을 모두 지운다', async () => {
    const calls: unknown[][] = [];
    const r = await syncQuestionCompetencies(fakeClient(calls, []) as never, 'q1', []);
    expect(r.error).toBeNull();
    expect(calls).toEqual([
      ['question_competencies', 'delete'],
      ['question_competencies', 'delete', 'eq', 'question_id', 'q1'],
    ]);
  });
  it('찾은 id 가 코드보다 적으면 쓰기 전에 오류', async () => {
    const calls: unknown[][] = [];
    const r = await syncQuestionCompetencies(fakeClient(calls, [rows2[0]]) as never, 'q1', ['CAP.E', 'CAP.F']);
    expect(r.error).toBeTruthy();
    expect(calls.some((c) => c[1] === 'upsert' || c[1] === 'delete')).toBe(false);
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
