import { describe, it, expect } from 'vitest';
import { INTERVIEW_BANK, selectInterview } from '../../supabase/functions/_shared/interviewBank';

describe('AI 활용 역량 면접 질문 은행', () => {
  it('질문마다 확인할 점·꼬리 질문·답변 평가 기준(우수·보통·미흡)이 있고 id 가 겹치지 않는다', () => {
    expect(new Set(INTERVIEW_BANK.map((q) => q.id)).size).toBe(INTERVIEW_BANK.length);
    for (const q of INTERVIEW_BANK) {
      expect(q.intent && q.rubric.strong && q.rubric.adequate && q.rubric.weak).toBeTruthy();
      expect(q.probes.length).toBeGreaterThan(0);
    }
  });
  it('시험 과제(가상 데이터)에 묶인 말이 없다 — 범용 질문만', () => {
    const text = INTERVIEW_BANK.map((q) => q.question + q.intent + q.probes.join('')).join('\n');
    for (const w of ['주문', '매출', 'ROAS', '카테고리', '재구매', '이 과제', '이번 시험', '제출한 보고서']) expect(text).not.toContain(w);
  });
});

describe('지원자별 질문 고르기', () => {
  it('판정이 없으면 공통 6문항: 학습·도구로 시작해 보안·윤리로 끝난다', () => {
    const r = selectInterview([]);
    expect(r.questions).toHaveLength(6);
    expect(r.questions[0].category).toBe('learn');
    expect(r.questions[1].category).toBe('tools');
    expect(r.questions.at(-1)!.category).toBe('ethics');
    expect(r.questions.every((q) => q.reason === 'common')).toBe(true);
  });
  it('낮게 판정된 역량 2개는 보완 확인, 가장 높은 역량 1개는 강점 확인으로 넣는다', () => {
    const r = selectInterview([
      { code: 'CAP.E', level: 1, evidence: [{ ref: '턴 3' }] },
      { code: 'CAP.F', level: 2 },
      { code: 'CAP.B', level: 2 },
      { code: 'CAP.A', level: 4 },
    ]);
    const tailored = r.questions.filter((q) => q.reason !== 'common');
    expect(tailored.map((q) => [q.reason, q.category])).toEqual([['gap', 'verify'], ['gap', 'structure'], ['strength', 'learn']]);
    expect(tailored[0].why).toContain('턴 3');
    expect(r.goal).toContain('비판적 검증 역량');
    expect(new Set(r.questions.map((q) => q.id)).size).toBe(r.questions.length);
    expect(r.questions).toHaveLength(6);
  });
  it('모두 높으면 보완 확인 없이 강점 확인 1개와 공통 질문', () => {
    const r = selectInterview([{ code: 'CAP.B', level: 4 }, { code: 'CAP.E', level: 3 }]);
    expect(r.questions.filter((q) => q.reason === 'gap')).toHaveLength(0);
    expect(r.questions.filter((q) => q.reason === 'strength').map((q) => q.category)).toEqual(['structure']);
  });
});
