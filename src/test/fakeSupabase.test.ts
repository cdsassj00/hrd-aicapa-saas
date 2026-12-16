import { describe, it, expect } from 'vitest';
import { installFake } from '@/demo/fakeSupabase';

function client() {
  const c: Record<string, unknown> = { auth: {} };
  Object.defineProperty(c, 'functions', { configurable: true, get: () => ({ invoke: async () => ({ data: 'real' }) }) });
  installFake(c, {
    tables: {
      exams: [{ id: 'e1', org_id: 'o', title: 'A' }],
      exam_sessions: [
        { id: 's1', exam_id: 'e1', org_id: 'o', score_total: 80, status: 'passed' },
        { id: 's2', exam_id: 'e1', org_id: 'o', score_total: null, status: 'submitted' },
      ],
      answers: [{ id: 'a1', session_id: 's1', question_id: 'q1', score: 5 }],
    },
    user: { id: 'u', email: 'u@x' },
    rpc: { add: (a: { x: number }) => a.x + 1 },
  });
  return c as any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describe('체험용 가짜 백엔드', () => {
  it('필터·정렬·단건과 내장 관계(exams(*))', async () => {
    const sb = client();
    const { data } = await sb.from('exam_sessions').select('*, exams(*)').eq('id', 's1').single();
    expect(data.exams.title).toBe('A');
    const { data: graded } = await sb.from('exam_sessions').select('id').not('score_total', 'is', null);
    expect(graded.map((r: { id: string }) => r.id)).toEqual(['s1']);
    const { data: back } = await sb.from('exam_sessions').select('id, answers(score)').order('id', { ascending: false });
    expect(back[0].id).toBe('s2');
    expect(back[1].answers).toEqual([expect.objectContaining({ score: 5 })]);
  });
  it('저장은 메모리에서만: insert·update·upsert·delete', async () => {
    const sb = client();
    await sb.from('answers').upsert({ session_id: 's1', question_id: 'q1', score: 9 }, { onConflict: 'session_id,question_id' });
    await sb.from('answers').insert({ session_id: 's2', question_id: 'q1' });
    await sb.from('exam_sessions').update({ status: 'failed' }).eq('id', 's2');
    await sb.from('exam_sessions').delete().eq('id', 's1');
    const { data: ans } = await sb.from('answers').select('*');
    expect(ans).toHaveLength(2);
    expect(ans.find((a: { session_id: string }) => a.session_id === 's1').score).toBe(9);
    const { data: ss, count } = await sb.from('exam_sessions').select('*', { count: 'exact' });
    expect(count).toBe(1);
    expect(ss[0].status).toBe('failed');
  });
  it('rpc 표, 없는 함수는 안내 오류, 로그인은 체험 사용자', async () => {
    const sb = client();
    expect((await sb.rpc('add', { x: 1 })).data).toBe(2);
    expect((await sb.functions.invoke('ai-grade')).error.message).toMatch(/체험/);
    expect((await sb.auth.getUser()).data.user.id).toBe('u');
  });
});
