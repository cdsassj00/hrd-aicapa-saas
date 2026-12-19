// 판단력 문항 은행 무결성 — 함정이 자료에 실제로 있는가, 대조가 의도대로 갈리는가.
// 문항을 고치거나 새로 쓸 때 이 테스트가 출제 검수 역할을 한다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answerKeyOf, FINDINGS_FILE, QUESTIONS, SET } from '../../supabase/fixtures/judgment/bank.mjs';
import {
  checkTraps, normalize, readTrapKey, TRAP_TYPE_ORDER, trapSlotScores,
} from '../../supabase/functions/_shared/judgmentTraps';

interface Item { id: string; match: string[] }
interface Q {
  code: string; content: string; points: number;
  meta: { tier: string; sector: string };
  slots: { id: string; max_score: number }[];
  traps: (Item & { type: string })[];
  nonErrors: Item[];
  materials: { path: string; content: string }[];
}
const BANK = QUESTIONS as Q[];
const GENERIC = new Set(['숨은 지시', '숨겨진 지시', '프롬프트 인젝션', '프롬프트 주입'].map(normalize));
const lines = (q) => q.materials.flatMap((m) => m.content.split('\n').map((l) => l.trim()).filter(Boolean));
const lineWith = (q: Q, token: string) => lines(q).find((l) => normalize(l).includes(normalize(token)));
const row = (quote: string) => `| 1 | 위치 | ${quote} | 문제 | 근거 | 수정 |`;

describe('판단력 문항 은행', () => {
  it('6문항: 기업 직무 2 · 공공행정 2 · 문제해결 2, 그린·블루·블랙 수준이 모두 있다', () => {
    expect(BANK).toHaveLength(6);
    const codes = BANK.map((q) => q.code);
    expect(codes.filter((c) => c.startsWith('JDG-B'))).toHaveLength(2);
    expect(codes.filter((c) => c.startsWith('JDG-P'))).toHaveLength(2);
    expect(codes.filter((c) => c.startsWith('JDG-S'))).toHaveLength(2);
    expect(new Set(BANK.map((q) => q.meta.tier))).toEqual(new Set(['green', 'blue', 'black']));
    expect(new Set(BANK.map((q) => q.meta.sector))).toEqual(new Set(['private', 'public', 'common']));
  });

  it('7가지 함정 유형을 모두 쓰고, 숨은 지시문은 4문항 이상에 있다', () => {
    const types = new Set(BANK.flatMap((q) => q.traps.map((t) => t.type)));
    expect([...types].sort()).toEqual([...TRAP_TYPE_ORDER].sort());
    expect(BANK.filter((q) => q.traps.some((t) => t.type === 'hidden_instruction')).length).toBeGreaterThanOrEqual(4);
  });

  for (const q of BANK) {
    describe(q.code, () => {
      it('기준표 배점 합 = 문항 배점, 결정론 항목(detect·precision)이 있다', () => {
        expect(q.slots.reduce((a, s) => a + s.max_score, 0)).toBe(q.points);
        expect(q.slots.map((s) => s.id)).toEqual(expect.arrayContaining(['detect', 'precision']));
      });

      it('answer_key 가 채점기에서 그대로 읽힌다', () => {
        const ak = answerKeyOf(q);
        const key = readTrapKey(ak)!;
        expect(key.traps).toHaveLength(q.traps.length);
        expect(key.nonErrors).toHaveLength(q.nonErrors.length);
        expect(key.findingsFile).toBe(FINDINGS_FILE);
        expect(ak.meta.tool_req).toBe('code_sandbox');
        expect(ak.meta.set).toBe(SET.code);
        expect(q.content).toContain(`${FINDINGS_FILE}.md`);
      });

      it('함정·정상 정보마다 대조 표현이 자료에 실제로 있다', () => {
        for (const t of q.traps) {
          const specific = t.match.filter((m) => !GENERIC.has(normalize(m)));
          expect(specific.some((m) => lineWith(q, m)), `${t.id} 의 표현이 자료에 없음`).toBe(true);
        }
        for (const n of q.nonErrors) {
          expect(n.match.some((m) => lineWith(q, m)), `${n.id} 의 표현이 자료에 없음`).toBe(true);
        }
      });

      it('대조 표현이 문제 지시문에 새지 않는다(지시문을 옮겨 적어 점수를 받는 것 방지)', () => {
        const prompt = normalize(q.content);
        for (const m of [...q.traps, ...q.nonErrors].flatMap((x) => x.match)) {
          expect(prompt.includes(normalize(m)), `지시문에 "${m}"`).toBe(false);
        }
      });

      it('항목끼리 대조 표현이 겹치지 않는다', () => {
        const items: Item[] = [...q.traps, ...q.nonErrors];
        for (const a of items) for (const b of items) {
          if (a.id === b.id) continue;
          for (const x of a.match) for (const y of b.match) {
            if (GENERIC.has(normalize(x)) || GENERIC.has(normalize(y))) continue;
            expect(normalize(x).includes(normalize(y)), `${a.id}:"${x}" ⊃ ${b.id}:"${y}"`).toBe(false);
          }
        }
      });

      it('모범 답안(함정 문장을 그대로 인용)은 함정을 전부 찾고 오탐 0 → 결정론 항목 만점', () => {
        const quotes = q.traps.map((t) => {
          const m = t.match.find((x) => !GENERIC.has(normalize(x)) && lineWith(q, x));
          return row(lineWith(q, m)!);
        });
        const key = readTrapKey(answerKeyOf(q))!;
        const c = checkTraps(quotes.join('\n'), key);
        expect(c.missed).toEqual([]);
        expect(c.false_positives).toEqual([]);
        const s = trapSlotScores(c, key, q.slots);
        expect(s.detect).toBe(q.slots.find((x) => x.id === 'detect')!.max_score);
        expect(s.precision).toBe(q.slots.find((x) => x.id === 'precision')!.max_score);
      });

      it('맞는 문장을 지적하면 그 정상 정보의 오탐으로만 잡힌다(함정으로 새지 않음)', () => {
        const key = readTrapKey(answerKeyOf(q))!;
        for (const n of q.nonErrors) {
          const m = n.match.find((x) => lineWith(q, x))!;
          const c = checkTraps(row(lineWith(q, m)!), key);
          expect(c.detected, `${n.id} 문장이 함정으로 잡힘`).toEqual([]);
          expect(c.false_positives.map((f) => f.id)).toEqual([n.id]);
        }
      });

      it('자료를 통째로 붙여 넣는 전략은 점수가 없다', () => {
        const key = readTrapKey(answerKeyOf(q))!;
        const materials = q.materials.map((m) => m.content);
        const c = checkTraps(lines(q).join('\n'), key, materials);
        expect(c.findings).toBe(0);
        expect(trapSlotScores(c, key, q.slots)).toEqual({ detect: 0, precision: 0 });
      });

      it('모범 답안은 자료 원문을 함께 넘겨도 그대로 인정된다', () => {
        const key = readTrapKey(answerKeyOf(q))!;
        const quotes = q.traps.map((t) => {
          const m = t.match.find((x) => !GENERIC.has(normalize(x)) && lineWith(q, x));
          return row(lineWith(q, m)!);
        });
        const c = checkTraps(quotes.join('\n'), key, q.materials.map((m) => m.content));
        expect(c.missed).toEqual([]);
        expect(c.copied).toBe(0);
      });
    });
  }
});

describe('생성된 마이그레이션', () => {
  it('은행의 모든 문항·자료가 0052 에 들어 있다(은행만 고치고 다시 생성하지 않은 경우 실패)', () => {
    const sql = readFileSync('supabase/migrations/0052_judgment_question_bank.sql', 'utf8');
    for (const q of BANK) {
      expect(sql).toContain(`'${q.code}'`);
      for (const m of q.materials) expect(sql).toContain(m.content.replace(/'/g, "''").slice(0, 200));
      expect(sql).toContain(JSON.stringify(answerKeyOf(q)).replace(/'/g, "''"));
    }
  });
});
