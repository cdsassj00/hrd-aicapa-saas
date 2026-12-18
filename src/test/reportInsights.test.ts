import { describe, it, expect } from 'vitest';
import {
  userTurns, buildInsightMessages, parseInsights, behaviorProfile, BEHAVIORS, QUESTION_TYPES,
} from '../../supabase/functions/_shared/reportInsights';
import { PROCESS_RUBRIC, rubricForPrompt } from '../../supabase/functions/_shared/competencyRubric';

const events = [
  { seq: 5, role: 'assistant', kind: 'message', content: { text: '네, 정리하겠습니다.' } },
  { seq: 2, role: 'user', kind: 'message', content: { text: '먼저 데이터 구조부터 보여줘' } },
  { seq: 7, role: 'user', kind: 'message', content: { text: '  ' } },
  { seq: 9, role: 'user', kind: 'message', content: { text: 'ROAS 9.8은 보고 값이니 다시 계산해줘' } },
  { seq: 10, role: 'tool', kind: 'tool_call', content: { tool: 'run_python' } },
];

describe('6대 역량 행동 기준표', () => {
  it('CAP.A~F 여섯 개, 각 역량에 4단계 행동 기준과 결과물 관찰 지점이 있다', () => {
    expect(PROCESS_RUBRIC.map((r) => r.code)).toEqual(['CAP.A', 'CAP.B', 'CAP.C', 'CAP.D', 'CAP.E', 'CAP.F']);
    for (const r of PROCESS_RUBRIC) {
      expect(Object.keys(r.levels).sort()).toEqual(['1', '2', '3', '4']);
      expect(r.observe.deliverable.length).toBeGreaterThan(0);
    }
    expect(rubricForPrompt()).toContain('4(우수)');
  });
});

describe('응시자 지시 턴 뽑기', () => {
  it('응시자 메시지만, seq 순서로, 빈 메시지는 빼고 1부터 번호', () => {
    expect(userTurns(events)).toEqual([
      { turn: 1, seq: 2, text: '먼저 데이터 구조부터 보여줘' },
      { turn: 2, seq: 9, text: 'ROAS 9.8은 보고 값이니 다시 계산해줘' },
    ]);
  });
});

describe('분석 지시문', () => {
  it('결과물 파일·답안·함정·기준표·질문 유형을 넣고, AI 사용법 면접이 아님을 밝힌다', () => {
    const msgs = buildInsightMessages({
      examTitle: '체험 회차',
      items: [{ order: 4, title: '주문 데이터 분석', type: 'work_based', score: 21, points: 50, competencies: ['비판적 검증 역량'], traps: 'ROAS 는 보고 값', answerText: '완료 주문 271건 기준' }],
      deliverables: [{ name: 'summary.md', text: '# 요약\n재구매율 34.7%' }],
      turns: userTurns(events),
      transcript: '[응시자] 먼저 데이터 구조부터 보여줘',
    });
    const sys = String(msgs[0].content);
    const user = String(msgs[1].content);
    expect(sys).toMatch(/AI 를 어떻게 썼는지' 묻는 면접이 아니다/);
    expect(user).toContain('### summary.md');
    expect(user).toContain('재구매율 34.7%');
    expect(user).toContain('완료 주문 271건 기준');
    expect(user).toContain('심어 둔 함정');
    expect(user).toContain('CAP.E');
    for (const q of QUESTION_TYPES) expect(user).toContain(q.key);
    for (const b of BEHAVIORS) expect(user).toContain(b.key);
  });
});

const q = (type: string, extra: Record<string, unknown> = {}) => ({
  type, competency: 'CAP.F', question: `${type} 질문`, why: '결과물 3절의 결론 때문', probes: ['꼬리 1', '꼬리 2', '꼬리 3', '꼬리 4'],
  rubric: { strong: '근거와 대안을 함께 말함', adequate: '근거만 말함', weak: 'AI가 그렇게 했다고만 말함' }, ...extra,
});
const raw = JSON.stringify({
  turn_tags: [
    { turn: 1, tags: ['explore', 'nonsense'] },
    { turn: 2, tags: ['verify', 'revise', 'judge', 'define'] },
    { turn: 9, tags: ['verify'] },
  ],
  process_summary: '자료를 먼저 살피고 보고 수치를 다시 계산하게 했다.',
  key_moments: [{ turn: 2, tag: 'verify', note: '보고 ROAS 를 그대로 쓰지 않고 재계산 요청' }, { turn: 7, tag: 'verify', note: '범위 밖' }],
  competency_judgments: [
    { code: 'CAP.E', level: 4, rationale: '함정 수치를 찾아 바로잡음', evidence: [{ source: '대화', ref: '턴 2', text: '보고 ROAS 재계산 요청' }] },
    { code: 'cap.b', level: 2, rationale: '소문자 코드도 받음', evidence: [{ source: '결과물', ref: 'summary.md', text: '지표 정의 없음' }] },
    { code: 'CAP.E', level: 1, rationale: '중복은 버림', evidence: [{ source: '대화', ref: '턴 1', text: 'x' }] },
    { code: 'CAP.C', level: 3, rationale: '근거가 없으면 버림', evidence: [] },
    { code: 'CAP.Z', level: 3, rationale: '모르는 코드', evidence: [{ source: '대화', ref: '', text: 'x' }] },
    { code: 'CAP.D', level: 5, rationale: '범위 밖 수준', evidence: [{ source: '대화', ref: '', text: 'x' }] },
  ],
  strengths: [{ text: '보고 수치를 검증했다', competency: 'CAP.E', ref: '턴 2' }, '문자열도 받는다'],
  risks: [{ text: '재구매율 기준 설명 부족', competency: 'CAP.B', ref: 'summary.md' }],
  interview: {
    goal: '결과물의 결론을 스스로 방어할 수 있는지',
    questions: [
      q('deep_dive'), q('ai_reflection'), q('ownership'), q('ai_reflection'), q('tradeoff', { type: 'weird' }),
      q('transfer', { rubric: { strong: '', weak: '' } }),
    ],
  },
});

describe('분석 결과 해석', () => {
  const r = parseInsights('```json\n' + raw + '\n```', 2);
  it('행동 태그: 모르는 태그·범위 밖 턴을 버리고 3개까지', () => {
    expect(r.turn_tags).toEqual([{ turn: 1, tags: ['explore'] }, { turn: 2, tags: ['verify', 'revise', 'judge'] }]);
    expect(r.key_moments).toHaveLength(1);
  });
  it('역량 판정: 코드·수준이 맞고 근거가 있는 것만, 중복 없이 코드 순', () => {
    expect(r.competency_judgments.map((j) => [j.code, j.level])).toEqual([['CAP.B', 2], ['CAP.E', 4]]);
  });
  it('면접: 소유권 확인이 맨 앞, AI 협업 성찰은 하나, 평가 기준 없는 질문은 버림, 모르는 유형은 심층으로', () => {
    expect(r.interview.goal).toContain('방어');
    expect(r.interview.questions.map((x) => x.type)).toEqual(['ownership', 'deep_dive', 'ai_reflection', 'deep_dive']);
    expect(r.interview.questions[0].probes).toHaveLength(3);
  });
  it('근거 노트: 문자열도 받고 역량 코드를 정리', () => {
    expect(r.strengths[1]).toEqual({ text: '문자열도 받는다', competency: '', ref: '' });
    expect(r.risks[0].competency).toBe('CAP.B');
  });
  it('JSON 이 아니거나 질문이 없으면 실패로 알린다', () => {
    expect(() => parseInsights('not json', 1)).toThrow(/해석/);
    expect(() => parseInsights('{"interview":{"questions":[]}}', 1)).toThrow(/면접 질문/);
  });
});

describe('사고 과정 프로필', () => {
  it('태그별 횟수·흐름·검증 비율', () => {
    const p = behaviorProfile(parseInsights(raw, 2));
    expect(p.counts.find((c) => c.key === 'verify')?.count).toBe(1);
    expect(p.sequence).toEqual([{ turn: 1, key: 'explore' }, { turn: 2, key: 'verify' }]);
    expect(p.checkRate).toBe(50);
  });
});
