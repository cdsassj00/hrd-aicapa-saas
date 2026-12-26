// 답안 임시 보관함 — 서버로 가기 전에 창이 닫혀도 마지막 글이 남는지
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDrafts, draftRow, dropDraft, newerDrafts, putDraft, readDrafts, slotDraft, textDraft } from '@/lib/answerDrafts';

describe('답안 임시 보관함', () => {
  beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

  it('같은 문항은 마지막 글만 남기고, 글과 칸 답은 따로 둔다', () => {
    putDraft(textDraft('s1', 'q1', '가'));
    putDraft(textDraft('s1', 'q1', '가나'));
    putDraft(slotDraft('s1', 'q1', { a: '1' }));
    putDraft(textDraft('s2', 'q1', '다른 응시'));
    expect(readDrafts('s1').map((d) => d.content || d.slot_values)).toEqual(['가나', { a: '1' }]);
  });

  it('저장된 내용과 같을 때만 지운다 — 저장하는 사이 더 쓴 글은 남는다', () => {
    const sent = textDraft('s1', 'q1', '가');
    putDraft(textDraft('s1', 'q1', '가나'));
    dropDraft(sent);
    expect(readDrafts('s1')).toHaveLength(1);
    dropDraft(textDraft('s1', 'q1', '가나'));
    expect(localStorage.getItem('pendingAnswers_s1')).toBeNull();
  });

  it('다시 들어오면 서버 답보다 나중에 쓴 것만 되살린다', () => {
    const d = { ...textDraft('s1', 'q1', '마지막 글'), submitted_at: '2026-12-26T16:19:51.000Z' };
    expect(newerDrafts([d], [])).toEqual([d]);
    expect(newerDrafts([d], [{ question_id: 'q1', submitted_at: '2026-12-26T16:19:40+00:00' }])).toEqual([d]);
    expect(newerDrafts([d], [{ question_id: 'q1', submitted_at: '2026-12-26T16:25:00+00:00' }])).toEqual([]);
  });

  it('표에 넣을 행에는 보관함 전용 값이 섞이지 않는다', () => {
    expect(Object.keys(draftRow(textDraft('s1', 'q1', '가')))).toEqual(['session_id', 'question_id', 'content', 'submitted_at']);
    expect(draftRow(slotDraft('s1', 'q1', { a: '1' })).slot_values).toEqual({ a: '1' });
  });

  it('제출하면 비우고, 저장소가 막혀도 응시는 계속된다', () => {
    putDraft(textDraft('s1', 'q1', '가'));
    clearDrafts('s1');
    expect(readDrafts('s1')).toEqual([]);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('막힘'); });
    expect(putDraft(textDraft('s1', 'q1', '가'))).toBe(false);
  });
});
