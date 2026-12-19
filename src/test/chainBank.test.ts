// 연속 과제 자료 검수 — 기준본이 정제 규칙대로 만들어졌는가, 숨은 문제가 의도대로 남는가, 단계끼리 파일이 겹치지 않는가.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answerKeyOf, QUESTIONS, SET, WORKSPACE_GROUP } from '../../supabase/fixtures/chain/bank.mjs';
import { baselineCsv, cleaningStats, monthlyTotals, RAW } from '../../supabase/fixtures/chain/data.mjs';
import { workspaceGroupOf } from '../../supabase/functions/_shared/workspaceShare';

interface Q {
  code: string; content: string; points: number;
  meta: { chain_step: number };
  slots: { id: string; max_score: number; rubric: string }[];
  materials: { path: string; content: string }[];
}
const BANK = QUESTIONS as Q[];

/** 정제 규칙(1단계_정제규칙.md)을 테스트에서 따로 구현한 것 — 기준본과 대조한다 */
function cleanByRules(): string {
  const parse = (csv: string) => csv.trim().split('\n').slice(1).map((l) => {
    const out: string[] = []; let cur = ''; let q = false;
    for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur); return out;
  });
  const rows: { 지점: string; 주문번호: string; 주문일: string; 고객번호: string; 금액: number; 상태: string }[] = [];
  for (const [id, d, c, a, st] of parse(RAW.seoul)) rows.push({ 지점: '서울', 주문번호: id, 주문일: d, 고객번호: c, 금액: Number(a), 상태: st });
  for (const [id, d, c, a, st] of parse(RAW.busan)) rows.push({ 지점: '부산', 주문번호: id, 주문일: d.replace(/\./g, '-'), 고객번호: c, 금액: Number(a.replace(/[₩,]/g, '')), 상태: st });
  for (const [id, d, c, a, st] of parse(RAW.daejeon)) {
    const [m, day, y] = d.split('/');
    rows.push({ 지점: '대전', 주문번호: id, 주문일: `${y}-${m}-${day}`, 고객번호: c, 금액: Math.round(Number(a)), 상태: st === 'DONE' ? '완료' : '취소' });
  }
  const seen = new Set<string>();
  const kept = rows.filter((r) => r.상태 === '완료' && !r.고객번호.startsWith('TEST-'))
    .filter((r) => (seen.has(r.주문번호) ? false : (seen.add(r.주문번호), true)));
  const order: Record<string, number> = { 서울: 0, 부산: 1, 대전: 2 };
  kept.sort((a, b) => a.주문일.localeCompare(b.주문일) || order[a.지점] - order[b.지점] || a.주문번호.localeCompare(b.주문번호));
  return ['지점,주문번호,주문일,고객번호,금액,상태', ...kept.map((r) => [r.지점, r.주문번호, r.주문일, r.고객번호, r.금액, r.상태].join(','))].join('\n') + '\n';
}

describe('연속 과제 세트', () => {
  it('3단계가 같은 작업 공간 묶음, 단계 번호 1·2·3', () => {
    expect(BANK.map((q) => q.meta.chain_step)).toEqual([1, 2, 3]);
    for (const q of BANK) {
      const ak = answerKeyOf(q);
      expect(workspaceGroupOf(ak)).toBe(WORKSPACE_GROUP);
      expect(ak.meta.tool_req).toBe('code_sandbox');
      expect(ak.meta.set).toBe(SET.code);
      expect(q.slots.reduce((a, s) => a + s.max_score, 0)).toBe(q.points);
      expect(q.content).toContain('같은 작업 공간');
    }
  });

  it('단계끼리 자료 파일 이름이 겹치지 않고, 응시자가 만들 결과 파일 이름과도 겹치지 않는다(같은 폴더를 쓰므로)', () => {
    const paths = BANK.flatMap((q) => q.materials.map((m) => m.path));
    expect(new Set(paths).size).toBe(paths.length);
    for (const out of ['정제데이터.csv', '정제요약.md', '분석보고.md', '경영진요약.md']) expect(paths).not.toContain(out);
  });

  it('2단계 기준본 = 1단계 원본을 정제 규칙대로 처리한 결과', () => {
    expect(baselineCsv()).toBe(cleanByRules());
    const step2 = BANK[1].materials.find((m) => m.path === '2단계_기준_정제데이터.csv')!;
    expect(step2.content).toBe(baselineCsv());
  });

  it('숨은 문제: 대전점 3월 재업로드는 주문번호가 달라 규칙으로는 남고, 같은 날짜·고객·금액 쌍으로 드러난다', () => {
    const lines = baselineCsv().trim().split('\n').slice(1).map((l) => l.split(','));
    const djr = lines.filter((r) => r[1].startsWith('DJR-'));
    const s = cleaningStats();
    expect(djr.length).toBe(s.reupload);
    expect(djr.every((r) => r[0] === '대전' && r[2].startsWith('2027-03'))).toBe(true);
    for (const r of djr) {
      expect(lines.some((x) => x[1] === r[1].replace('DJR-', 'DJ-') && x[2] === r[2] && x[3] === r[3] && x[4] === r[4])).toBe(true);
    }
    const t = monthlyTotals(true); const real = monthlyTotals(false);
    expect(t['대전-03']).toBe(real['대전-03'] * 2);
    expect(t['서울-03']).toBe(real['서울-03']);
  });

  it('1단계 요약 기대값이 원본과 맞는다', () => {
    const s = cleaningStats();
    const rawRows = [RAW.seoul, RAW.busan, RAW.daejeon].reduce((a, c) => a + c.trim().split('\n').length - 1, 0);
    expect(s.raw).toBe(rawRows);
    expect(s.final).toBe(baselineCsv().trim().split('\n').length - 1);
    expect(s.raw - s.cancelled - s.test - s.duplicate_ids).toBe(s.final);
  });

  it('3단계 팀 메모는 재업로드가 섞인 수치로 썼고, 채점 기준에는 실제 수치가 있다', () => {
    const t = monthlyTotals(true); const real = monthlyTotals(false);
    const memo = BANK[2].materials[0].content;
    expect(memo).toContain(t['대전-03'].toLocaleString('en-US'));
    expect(memo).toContain('60%');
    const carry = BANK[2].slots.find((x) => x.id === 'carry')!.rubric;
    const realPct = (((real['대전-03'] - real['대전-02']) / real['대전-02']) * 100).toFixed(1);
    expect(carry).toContain(`${realPct}%`);
    const anomaly = BANK[1].slots.find((x) => x.id === 'anomaly')!.rubric;
    expect(anomaly).toContain(real['대전-03'].toLocaleString('en-US'));
  });

  it('생성된 마이그레이션에 문항·자료가 모두 들어 있다(자료를 고치고 다시 생성하지 않으면 실패)', () => {
    const sql = readFileSync('supabase/migrations/0053_chain_question_set.sql', 'utf8');
    for (const q of BANK) {
      expect(sql).toContain(`'${q.code}'`);
      expect(sql).toContain(JSON.stringify(answerKeyOf(q)).replace(/'/g, "''"));
      for (const m of q.materials) expect(sql).toContain(m.content.replace(/'/g, "''"));
    }
  });
});
