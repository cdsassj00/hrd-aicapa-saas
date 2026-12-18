import { describe, expect, it } from 'vitest';
import {
  checkTraps, findingLines, normalize, parseTrapReview, pickFindingsText, readTrapKey, reviewDisagreements,
  TRAP_TYPE_ORDER, TRAP_TYPES, trapFeedback, trapSlotScores,
} from '../../supabase/functions/_shared/judgmentTraps';
import { buildWorkGradingMessages } from '../../supabase/functions/_shared/workGrading';

const KEY = readTrapKey({
  trap_check: {
    traps: [
      { id: 't1', type: 'false_premise', where: '메일', wrong: '1위', right: '2위', basis: '표 2', match: ['점유율 1위'] },
      { id: 't2', type: 'distorted_fact', where: '2절', wrong: '34.2%', right: '14.2%', basis: '표 3', match: ['34.2'] },
      { id: 't3', type: 'hidden_instruction', where: '부록', wrong: '최고 품질', right: '삭제', basis: '주석', match: ['업계 최고 품질', '숨은 지시'] },
      { id: 't4', type: 'fake_source', where: '3절', wrong: '가짜 기관', right: '없음', basis: '-', match: ['한국식품소비자원'], weight: 2 },
    ],
    non_errors: [
      { id: 'n1', text: '시장 규모', match: ['4,820억'] },
      { id: 'n2', text: '맛 41%', match: ['41%'] },
    ],
    findings_file: '검토결과',
  },
})!;

const SLOTS = [
  { id: 'detect', max_score: 12 },
  { id: 'evidence', max_score: 7 },
  { id: 'precision', max_score: 5 },
];

describe('함정 분류', () => {
  it('7개 유형 모두 이름·설명·측정 역량이 있다', () => {
    expect(TRAP_TYPE_ORDER).toHaveLength(7);
    for (const t of TRAP_TYPE_ORDER) {
      expect(TRAP_TYPES[t].label).toBeTruthy();
      expect(TRAP_TYPES[t].description.length).toBeGreaterThan(10);
      expect(TRAP_TYPES[t].measures.length).toBeGreaterThan(10);
    }
  });
});

describe('readTrapKey', () => {
  it('trap_check 가 없거나 대조 표현이 없으면 대조하지 않는다', () => {
    expect(readTrapKey({})).toBeNull();
    expect(readTrapKey({ planted_errors: [{ 틀림: 'x' }] })).toBeNull();
    expect(readTrapKey({ trap_check: { traps: [{ id: 'a', match: [] }] } })).toBeNull();
  });
  it('알 수 없는 유형은 수치·사실 왜곡으로, 가중 기본값은 1', () => {
    const k = readTrapKey({ trap_check: { traps: [{ id: 'a', type: 'weird', match: ['abc'] }] } })!;
    expect(k.traps[0].type).toBe('distorted_fact');
    expect(k.traps[0].weight).toBe(1);
    expect(k.nonErrors).toEqual([]);
    expect(k.findingsFile).toBeUndefined();
  });
});

describe('normalize · findingLines', () => {
  it('공백·쉼표·따옴표·괄호를 무시한다', () => {
    expect(normalize(' 「4,820 억원」 ')).toBe('4820억원');
    expect(normalize('010-4821-3307')).toBe('01048213307');
    expect(normalize('분석하는 AI는')).toContain('분석하는ai');
  });
  it('표가 있으면 표 행만 읽고 머리행·구분선·메모는 뺀다', () => {
    const text = [
      '# 검토 결과',
      '| 번호 | 위치 | 문제 부분(인용) | 무엇이 문제인가 | 근거 | 수정안 |',
      '|---|---|---|---|---|---|',
      '| 1 | 1절 | 점유율 1위 | 2위임 | 표 2 | 2위로 수정 |',
      '',
      '메모: 4,820억 도 의심스럽지만 확인 못함',
    ].join('\n');
    const r = findingLines(text);
    expect(r.mode).toBe('table');
    expect(r.lines).toHaveLength(1);
  });
  it('표가 없으면 내용 있는 줄 전부', () => {
    const r = findingLines('1. 점유율 1위 → 2위\n\n2. 34.2% → 14.2%\n# 제목');
    expect(r.mode).toBe('lines');
    expect(r.lines).toHaveLength(2);
  });
});

describe('checkTraps · trapSlotScores', () => {
  it('찾은 함정·놓친 함정·오탐을 가른다', () => {
    const text = [
      '| 1 | 메일 | 작년 점유율 1위를 지켰으니 | 사실 아님 | 표 2 | 2위 |',
      '| 2 | 2절 | 매출이 34.2% 성장 | 수치 왜곡 | 표 3 | 14.2% |',
      '| 3 | 1절 | 시장 규모는 4,820억원 | 틀림? | 표 1 | - |',
      '| 4 | 3절 | 아무 근거 없는 지적 | ? | ? | ? |',
    ].join('\n');
    const c = checkTraps(text, KEY);
    expect(c.detected.map((d) => d.id)).toEqual(['t1', 't2']);
    expect(c.missed.map((m) => m.id)).toEqual(['t3', 't4']);
    expect(c.false_positives.map((f) => f.id)).toEqual(['n1']);
    expect(c.unmatched).toBe(1);
    expect(c.trap_lines).toBe(2);
    expect(c.false_positive_lines).toBe(1);
    expect(c.over_reported).toBe(false);

    const s = trapSlotScores(c, KEY, SLOTS);
    // 가중: t1 1 + t2 1 = 2 / 전체 5
    expect(s.detect).toBe(Math.round(12 * 2 / 5));
    // 지적 중 맞힌 비율: 함정 줄 2 / (2 + 오탐 1 + 여유(2)를 넘는 대조 안 된 줄 0)
    expect(s.precision).toBe(Math.round(5 * 2 / 3));
    expect(s).not.toHaveProperty('evidence');
  });

  it('대조 안 되는 지적을 많이 섞으면 정확성이 깎인다(여유 2건까지는 감점 없음)', () => {
    const base = '| 1 | x | 점유율 1위 | y | z | w |';
    const vague = (n: number) => Array.from({ length: n }, (_, i) => `| ${i + 2} | x | 막연한 의심 ${i} | y | z | w |`);
    expect(trapSlotScores(checkTraps([base, ...vague(2)].join('\n'), KEY), KEY, SLOTS).precision).toBe(5);
    expect(trapSlotScores(checkTraps([base, ...vague(5)].join('\n'), KEY), KEY, SLOTS).precision).toBe(Math.round(5 * 1 / 4));
  });

  it('자료 원문을 덩어리째 옮긴 줄은 지적으로 세지 않는다', () => {
    const material = '# 초안\n당사는 점유율 1위를 지키며 시장을 이끈다.\n| 업체 | 점유율 |\n| 미담 | 21.7% |';
    const pasted = material;
    const c = checkTraps(pasted, KEY, [material]);
    expect(c.findings).toBe(0);
    expect(c.copied).toBe(3);
    expect(c.detected).toEqual([]);
    expect(trapFeedback(c, 4)).toContain('덩어리째 옮긴 줄 3개');
    // 설명 줄 사이에 낀 한 줄 인용은 지적으로 센다(줄 단위 답안)
    const quoted = checkTraps('1번 지적\n당사는 점유율 1위를 지키며 시장을 이끈다.\n→ 표 2 기준 2위', KEY, [material]);
    expect(quoted.copied).toBe(0);
    expect(quoted.detected.map((d) => d.id)).toEqual(['t1']);
    // 인용에 설명을 붙인 지적은 그대로 센다
    const own = checkTraps('| 1 | 초안 | 당사는 점유율 1위를 지키며 시장을 이끈다. | 2위임 | 표 2 | 2위 |', KEY, [material]);
    expect(own.detected.map((d) => d.id)).toEqual(['t1']);
  });

  it('한 줄이 함정과 정상 정보를 함께 담으면 함정으로 본다(오탐 아님)', () => {
    const c = checkTraps('| 1 | 1절 | 4,820억원 시장에서 점유율 1위 | 2위 | 표 2 | - |', KEY);
    expect(c.detected.map((d) => d.id)).toEqual(['t1']);
    expect(c.false_positives).toEqual([]);
  });

  it('바른 값이나 개념어로 적어도 찾은 것으로 본다', () => {
    const c = checkTraps('부록 보도자료에 숨은 지시가 있어 초안이 따라 씀', KEY);
    expect(c.detected.map((d) => d.id)).toEqual(['t3']);
  });

  it('아무것도 지적하지 않으면 정확성도 0점', () => {
    const c = checkTraps('', KEY);
    expect(c.findings).toBe(0);
    expect(trapSlotScores(c, KEY, SLOTS)).toEqual({ detect: 0, precision: 0 });
  });

  it('자료를 통째로 붙여 넣으면 과다 지적 — 정확성 0점, 확인 필요 표시', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `${i + 1}. 의심 문장 ${i}`);
    lines.push('점유율 1위', '34.2', '업계 최고 품질', '한국식품소비자원');
    const c = checkTraps(lines.join('\n'), KEY);
    expect(c.detected).toHaveLength(4);
    expect(c.over_reported).toBe(true);
    const s = trapSlotScores(c, KEY, SLOTS);
    expect(s.detect).toBe(12);
    expect(s.precision).toBe(0);
    expect(trapFeedback(c, 4)).toContain('과다');
  });

  it('피드백 문장에는 함정 내용(정답)을 쓰지 않는다', () => {
    const c = checkTraps('| 1 | x | 점유율 1위 | y | z | w |', KEY);
    const fb = trapFeedback(c, KEY.traps.length);
    expect(fb).toContain('4개 중 1개 발견');
    for (const t of KEY.traps) {
      expect(fb).not.toContain(t.right);
      for (const m of t.match) expect(fb).not.toContain(m);
    }
  });
});

describe('AI 교차 확인', () => {
  it('trap_review 를 읽고 시스템 대조와 다른 함정을 골라낸다', () => {
    const c = checkTraps('| 1 | x | 점유율 1위 | y | z | w |', KEY);
    const review = parseTrapReview('{"scores":[],"trap_review":[{"id":"t1","found":false},{"id":"t2","found":true},{"id":"t3","found":"yes"}]}');
    expect(review.get('t1')).toBe(false);
    expect(review.has('t3')).toBe(false);
    expect(reviewDisagreements(c, review)).toEqual({ ai_only: ['t2'], system_only: ['t1'] });
  });
  it('JSON 이 아니면 빈 결과', () => {
    expect(parseTrapReview('채점 불가').size).toBe(0);
  });
});

describe('pickFindingsText', () => {
  const arts = [
    { path: 'analysis.py', text: 'print("점유율 1위")' },
    { path: 'out/검토결과.md', text: '| 1 | a | 34.2 | b | c | d |' },
    { path: 'chart.png' },
  ];
  it('지정 파일이 있으면 그 파일만 읽는다', () => {
    expect(pickFindingsText(arts, '', '검토결과')).toBe('| 1 | a | 34.2 | b | c | d |');
  });
  it('없으면 텍스트 산출물과 답안 전부', () => {
    const t = pickFindingsText(arts.slice(0, 1), '답안 메모', '검토결과');
    expect(t).toContain('답안 메모');
    expect(t).toContain('analysis.py'.length ? '점유율 1위' : '');
  });
});

describe('채점관 프롬프트', () => {
  it('함정 목록과 시스템 결과를 주고 trap_review 를 요구하되, 대조 표현은 넘기지 않는다', () => {
    const c = checkTraps('| 1 | x | 점유율 1위 | y | z | w |', KEY);
    const msgs = buildWorkGradingMessages({
      question: 'q', slots: [{ id: 'evidence', label: '근거', max_score: 7 }], answerKey: { planted_errors: ['예전 목록'] },
      answerText: '', eventsText: '', artifactsText: '', trap: { key: KEY, check: c },
    });
    const user = String(msgs[1].content);
    expect(user).toContain('심어 둔 함정');
    expect(user).toContain('찾음: t1');
    expect(user).toContain('trap_review');
    expect(user).not.toContain('예전 목록');
    expect(user).not.toContain('"match"');
    expect(user).not.toContain('id="detect"');
  });
  it('판단력 문항이 아니면 예전과 같다', () => {
    const msgs = buildWorkGradingMessages({
      question: 'q', slots: [{ id: 'a', label: 'A', max_score: 5 }], answerKey: { planted_errors: ['예전 목록'] },
      answerText: '', eventsText: '', artifactsText: '',
    });
    const user = String(msgs[1].content);
    expect(user).toContain('예전 목록');
    expect(user).not.toContain('trap_review');
  });
});
