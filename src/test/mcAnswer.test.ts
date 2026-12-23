import { describe, it, expect } from 'vitest';
import { circledLabel, gradeMc, optionText, optionValue, resolveMcChoice, resolveMcCorrect } from '@/lib/mcAnswer';
import { mcLineText, mcReportLine } from '@/lib/candidateReport';

const opts = (ids: string[], correct?: string) =>
  ids.map(id => ({ id, text: `보기 ${id}`, is_correct: id === correct }));
const ABCD = ['a', 'b', 'c', 'd'];
const plain = [{ text: '가' }, { text: '나' }, { text: '다' }];

describe('optionValue / optionText / circledLabel', () => {
  it('응시 화면과 같은 값 규칙', () => {
    expect(optionValue('가', 0)).toBe('가');
    expect(optionValue({ id: 'b', value: 'x' }, 1)).toBe('b');
    expect(optionValue({ value: 'x' }, 1)).toBe('x');
    expect(optionValue({ text: '가' }, 2)).toBe('2');
    expect(optionText({ label: '라벨' }, 0)).toBe('라벨');
    expect(optionText({}, 1)).toBe('옵션 2');
    expect(circledLabel(0)).toBe('①');
    expect(circledLabel(9)).toBe('⑩');
  });
});

describe('gradeMc', () => {
  it('id a~d + is_correct', () => {
    expect(gradeMc(opts(ABCD, 'b'), null, 'b')).toEqual({ chosenIndex: 1, correctIndex: 1, isCorrect: true, correctLabel: '보기 b' });
    expect(gradeMc(opts(ABCD, 'c'), null, 'b').isCorrect).toBe(false);
    const g = gradeMc(opts(ABCD, 'b'), null, '1');
    expect(g.chosenIndex).toBe(-1);
    expect(g.isCorrect).toBe(false);
  });

  it('1부터 시작하는 숫자 id 는 번호로 읽지 않는다', () => {
    const o = opts(['1', '2', '3', '4'], '2');
    expect(gradeMc(o, null, '1').isCorrect).toBe(false);
    expect(gradeMc(o, null, '2').isCorrect).toBe(true);
  });

  it('문자열 선택지·id 없는 객체 선택지', () => {
    expect(resolveMcChoice(['가', '나'], ' 나 ')).toBe(1);
    expect(resolveMcChoice(plain, '0')).toBe(0);
    expect(resolveMcChoice(plain, '7')).toBe(-1);
  });

  it('is_correct 가 없으면 correct_answer 로 — 숫자여도 던지지 않는다', () => {
    const o = opts(ABCD);
    for (const ca of ['2', 2, '②', 'B', '보기 b']) expect(resolveMcCorrect(o, ca)).toBe(1);
    expect(gradeMc(o, 2, 'b').isCorrect).toBe(true);
    expect(resolveMcCorrect(o, undefined)).toBe(-1);
    expect(resolveMcCorrect(['10', '20'], '20')).toBe(1);
  });

  it('정답 번호를 못 정하면 문자열 일치로 판정', () => {
    expect(gradeMc(opts(ABCD), 'x9', 'x9')).toMatchObject({ correctIndex: -1, isCorrect: true, correctLabel: 'x9' });
  });

  it('미응답', () => {
    for (const c of ['', undefined, null]) {
      expect(gradeMc(opts(ABCD, 'a'), null, c)).toMatchObject({ chosenIndex: -1, isCorrect: false });
    }
  });
});

describe('리포트 객관식 한 줄', () => {
  const key = { options: opts(ABCD, 'c') };
  const line = (content: string) => mcLineText(mcReportLine(key, content)!);

  it('오답·정답·미응답', () => {
    expect(line('b')).toBe('선택 ② · 정답 ③ ✗');
    expect(line('c')).toBe('선택 ③ · 정답 ✓');
    expect(line('')).toBe('미응답 · 정답 ③');
  });

  it('선택지에서 못 찾은 답은 원문, 정답을 모르면 생략', () => {
    expect(line('1')).toBe('선택 1 · 정답 ③ ✗');
    expect(mcLineText(mcReportLine({ options: opts(ABCD) }, 'a')!)).toBe('선택 ① ✗');
  });

  it('채점된 답안은 저장된 점수로 정오를 표시한다(채점관 수정 반영)', () => {
    expect(mcLineText(mcReportLine(key, 'b', 2)!)).toBe('선택 ② · 정답 ✓');
    expect(mcLineText(mcReportLine(key, 'c', 0)!)).toBe('선택 ③ · 정답 ③ ✗');
    expect(mcReportLine(key, 'c', null)!.isCorrect).toBe(true);
  });

  it('선택지가 없으면 줄을 만들지 않는다', () => {
    expect(mcReportLine({}, 'a')).toBeUndefined();
    expect(mcReportLine(null, 'a')).toBeUndefined();
  });
});
