import { describe, it, expect } from 'vitest';
import {
  userTurns, buildInsightMessages, parseInsights, behaviorProfile, BEHAVIORS,
} from '../../supabase/functions/_shared/reportInsights';

const events = [
  { seq: 5, role: 'assistant', kind: 'message', content: { text: '네, 정리하겠습니다.' } },
  { seq: 2, role: 'user', kind: 'message', content: { text: '먼저 데이터 구조부터 보여줘' } },
  { seq: 7, role: 'user', kind: 'message', content: { text: '  ' } },
  { seq: 9, role: 'user', kind: 'message', content: { text: 'ROAS 9.8은 보고 값이니 다시 계산해줘' } },
  { seq: 10, role: 'tool', kind: 'tool_call', content: { tool: 'run_python' } },
];

describe('응시자 지시 턴 뽑기', () => {
  it('응시자 메시지만, seq 순서로, 빈 메시지는 빼고 1부터 번호', () => {
    expect(userTurns(events)).toEqual([
      { turn: 1, seq: 2, text: '먼저 데이터 구조부터 보여줘' },
      { turn: 2, seq: 9, text: 'ROAS 9.8은 보고 값이니 다시 계산해줘' },
    ]);
  });
});

describe('분석 지시문', () => {
  it('문항 결과·함정·턴·행동 태그 정의를 모두 넣는다', () => {
    const msgs = buildInsightMessages({
      examTitle: '체험 회차',
      items: [{ order: 4, title: '주문 데이터 분석', type: 'work_based', score: 21, points: 50, competencies: ['데이터 분석'], traps: 'ROAS 는 보고 값' }],
      turns: userTurns(events),
      transcript: '[응시자] 먼저 데이터 구조부터 보여줘',
    });
    const user = String(msgs[1].content);
    expect(user).toContain('21/50점');
    expect(user).toContain('심어 둔 함정');
    expect(user).toContain('턴 2: ROAS 9.8');
    for (const b of BEHAVIORS) expect(user).toContain(b.key);
  });
});

const raw = JSON.stringify({
  turn_tags: [
    { turn: 1, tags: ['explore', 'nonsense'] },
    { turn: 2, tags: ['verify', 'revise', 'judge', 'define'] },
    { turn: 9, tags: ['verify'] },
  ],
  process_summary: '자료를 먼저 살피고 보고 수치를 다시 계산하게 했다.',
  key_moments: [{ turn: 2, tag: 'verify', note: '보고 ROAS 를 그대로 쓰지 않고 재계산 요청' }, { turn: 7, tag: 'verify', note: '범위 밖' }],
  strengths: [{ text: '보고 수치를 검증했다', competency: '결과 검증', turn: 2 }, '문자열도 받는다'],
  risks: [{ text: '재구매율 기준 설명 부족', competency: '데이터 분석', turn: null }],
  interview_questions: [
    { question: 'ROAS 9.8을 다시 계산한 이유는?', intent: '검증 습관', evidence: '턴 2', competency: '결과 검증', listen_for: ['측정 기준'], follow_up: '다른 지표는?' },
    { question: '', evidence: '빈 질문은 버림' },
  ],
});

describe('분석 결과 해석', () => {
  it('모르는 태그·범위 밖 턴을 버리고 태그는 3개까지', () => {
    const r = parseInsights('```json\n' + raw + '\n```', 2);
    expect(r.turn_tags).toEqual([
      { turn: 1, tags: ['explore'] },
      { turn: 2, tags: ['verify', 'revise', 'judge'] },
    ]);
    expect(r.key_moments).toHaveLength(1);
    expect(r.strengths).toEqual([
      { text: '보고 수치를 검증했다', competency: '결과 검증', turn: 2 },
      { text: '문자열도 받는다', competency: '', turn: null },
    ]);
    expect(r.interview_questions).toHaveLength(1);
  });
  it('질문이 하나도 없거나 JSON 이 아니면 실패로 알린다', () => {
    expect(() => parseInsights('not json', 1)).toThrow(/해석/);
    expect(() => parseInsights('{"interview_questions":[]}', 1)).toThrow(/면접 질문/);
  });
});

describe('사고 과정 프로필', () => {
  it('태그별 횟수·흐름·검증 비율', () => {
    const p = behaviorProfile(parseInsights(raw, 2));
    expect(p.counts.find((c) => c.key === 'verify')?.count).toBe(1);
    expect(p.counts.find((c) => c.key === 'explore')?.count).toBe(1);
    expect(p.sequence).toEqual([{ turn: 1, key: 'explore' }, { turn: 2, key: 'verify' }]);
    expect(p.checkRate).toBe(50);
  });
});
