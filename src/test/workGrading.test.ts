import { describe, it, expect } from 'vitest';
import {
  rubricSlots, summarizeEvents, summarizeArtifacts, buildWorkGradingMessages, parseWorkGrading, isTextArtifact,
} from '../../supabase/functions/_shared/workGrading';

const slots = [
  { id: 'works', label: '실제로 합쳤는가', max_score: 8 },
  { id: 'verify', label: '검증했는가', max_score: 4 },
];

describe('rubricSlots', () => {
  it('answer_key.slots 를 쓰고, 없으면 문항 전체 한 항목', () => {
    expect(rubricSlots({ slots: [{ id: 'a', label: 'A', max_score: 5, rubric: 'r' }] }, 30)).toEqual([{ id: 'a', label: 'A', rubric: 'r', max_score: 5 }]);
    expect(rubricSlots({}, 30)).toEqual([{ id: 'overall', label: '과제 수행 전반', max_score: 30 }]);
  });
});

describe('parseWorkGrading', () => {
  it('배점 범위로 자르고 빠진 항목은 0점 + 확인 필요', () => {
    const r = parseWorkGrading('{"scores":[{"id":"works","score":99,"reason":"합침"}],"summary":"좋음"}', slots);
    expect(r.slot_scores).toEqual({ works: 8, verify: 0 });
    expect(r.score).toBe(8);
    expect(r.feedback).toContain('확인 필요');
    expect(r.feedback).toContain('총평: 좋음');
  });
  it('JSON 앞뒤에 말이 붙어도 읽는다', () => {
    expect(parseWorkGrading('결과: {"scores":[{"id":"verify","score":3}]} 끝', slots).slot_scores.verify).toBe(3);
  });
  it('엉뚱한 응답이면 전부 0점', () => {
    expect(parseWorkGrading('모르겠습니다', slots).score).toBe(0);
  });
});

describe('summarize', () => {
  it('대화·실행을 순서대로 대본으로', () => {
    const t = summarizeEvents([
      { seq: 2, role: 'assistant', kind: 'tool_call', content: { tool: 'run_command', args: { cmd: 'python a.py' } } },
      { seq: 1, role: 'user', kind: 'message', content: { text: '12개 파일 합쳐줘' } },
    ]);
    expect(t.indexOf('[응시자] 12개 파일 합쳐줘')).toBeLessThan(t.indexOf('[실행 요청] run_command'));
  });
  it('길면 앞뒤를 남기고 줄인다', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ seq: i, role: 'user', kind: 'message', content: { text: 'x'.repeat(100) } }));
    const t = summarizeEvents(many, 5000);
    expect(t.length).toBeLessThan(5200);
    expect(t).toContain('중간 기록 생략');
  });
  it('바이너리 파일은 본문 없이 표시', () => {
    expect(isTextArtifact('out/chart.png')).toBe(false);
    expect(isTextArtifact('out/result.csv')).toBe(true);
    expect(summarizeArtifacts([{ path: 'chart.png', bytes: 10 }])).toContain('바이너리');
  });
  it('프롬프트에 기준표와 심어 둔 오류가 들어간다', () => {
    const m = buildWorkGradingMessages({ question: 'Q', slots, answerKey: { planted_errors: ['합계 오류'] }, answerText: '', eventsText: 'E', artifactsText: 'A' });
    expect(m[1].content).toContain('id="works"');
    expect(m[1].content).toContain('합계 오류');
  });
});
