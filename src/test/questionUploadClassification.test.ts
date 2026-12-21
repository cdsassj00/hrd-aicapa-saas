import { describe, it, expect, vi } from 'vitest';
import * as XLSX from 'xlsx';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { parseJson, dryRun, SAMPLE_PAYLOAD } from '@/lib/questionSetUpload';
import { generateTemplate, parseRows } from '@/lib/questionBulkUpload';
import { toDbQuestion } from '../../supabase/functions/_shared/questionShape';

const q = (extra: Record<string, unknown> = {}) => ({
  content: '문항', type: 'essay', max_score: 10, ...extra,
});
const payloadOf = (standalone: unknown[], sets: unknown[] = []) => {
  const r = parseJson(JSON.stringify({ version: 1, sets, standalone }));
  if (!r.data) throw new Error(r.error);
  return r.data;
};

describe('JSON 업로드 분류', () => {
  it('competency·sector 를 받고, 옛 category·grade 도 받는다', () => {
    const p = payloadOf([q({ competency: ['CAP.E', 'LIT'], sector: 'public', category: '데이터분석', grade: 'blue' })]);
    expect(p.standalone[0].competency).toEqual(['CAP.E', 'LIT']);
    expect(p.standalone[0].sector).toBe('public');
  });

  it('모르는 역량 코드는 스키마 오류, 4개 이상도 오류', () => {
    expect(parseJson(JSON.stringify({ standalone: [q({ competency: ['XXX'] })] })).error).toBeTruthy();
    expect(parseJson(JSON.stringify({ standalone: [q({ competency: ['CAP.A', 'CAP.B', 'CAP.C', 'CAP.D'] })] })).error).toBeTruthy();
  });

  it('독립 문항도 category 없이 통과한다(오류 없음)', () => {
    const rep = dryRun(payloadOf([q({ competency: ['CAP.A'] })]), []);
    expect(rep.errors).toEqual([]);
    expect(rep.ok).toBe(true);
  });

  it('category 가 있으면 계속 검증한다', () => {
    expect(parseJson(JSON.stringify({ standalone: [q({ category: '엉뚱' })] })).error).toBeTruthy();
  });

  it('역량 미지정 문항 수를 경고한다(세트+독립)', () => {
    const p = payloadOf(
      [q(), q({ competency: ['CAP.A'] })],
      [{ title: '세트', questions: [q(), q({ competency: [] }), q({ competency: ['CAP.B'] })] }],
    );
    const rep = dryRun(p, []);
    expect(rep.warnings).toContain('역량 미지정 3문항 — 구성 요약에서 미분류로 보입니다');
    expect(rep.ok).toBe(true);
  });

  it('모두 지정되면 경고 없음', () => {
    const rep = dryRun(payloadOf([q({ competency: ['CAP.A'] })]), []);
    expect(rep.warnings.some(w => w.startsWith('역량 미지정'))).toBe(false);
  });

  it('샘플 payload 는 category/grade 없이 competency/sector 를 가진다', () => {
    const s = SAMPLE_PAYLOAD.sets[0];
    expect((s as any).category).toBeUndefined();
    for (const x of s.questions) {
      expect((x as any).category).toBeUndefined();
      expect((x as any).grade).toBeUndefined();
      expect(x.competency?.length).toBeGreaterThan(0);
      expect(x.sector).toBeTruthy();
    }
    expect(dryRun(SAMPLE_PAYLOAD, ['case_study.pdf', 'sample_data.csv']).errors).toEqual([]);
  });
});

describe('toDbQuestion meta', () => {
  it('answer_key.meta 를 넣고 다른 키는 유지한다', () => {
    const row = toDbQuestion({ content: 'x', type: 'essay', max_score: 5, category: '데이터분석', tags: ['공공'] }, 'org', null);
    expect(row.answer_key.meta).toEqual({ sector: 'public' });
    expect(row.answer_key.category).toBe('데이터분석');
    expect(row.answer_key.tags).toEqual(['공공']);
  });
  it('sector 가 tags 보다 우선하고 judgment_points 는 걸러진다', () => {
    const row = toDbQuestion({ content: 'x', sector: 'private', tags: ['공공'], judgment_points: ['source_check', 'bogus'] }, 'org', null);
    expect(row.answer_key.meta).toEqual({ sector: 'private', judgment_points: ['source_check'] });
  });
});

const sheetRows = (rows: unknown[][]) => rows;
const HEADER = ['문제코드', '역량', '분야', '난이도*', '유형*', '문제내용*', '배점'];

describe('엑셀 템플릿·파서', () => {
  it('템플릿 헤더: 역량·분야가 문제코드 바로 뒤, 카테고리·등급 없음', () => {
    const ws = generateTemplate().Sheets['문제은행'];
    const header = (XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][])[0];
    expect(header.slice(0, 3)).toEqual(['문제코드', '역량', '분야']);
    expect(header.some((h: string) => h.includes('카테고리'))).toBe(false);
    expect(header).not.toContain('등급');
  });

  it('템플릿 샘플 행이 그대로 파싱된다', () => {
    const ws = generateTemplate().Sheets['문제은행'];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];
    const parsed = parseRows(rows);
    expect(parsed.length).toBeGreaterThan(0);
    expect((parsed as any)._warnings).toBeUndefined();
  });

  it('카테고리 열 없이도 행이 받아들여지고 분야 공공 → public', () => {
    const [r] = parseRows(sheetRows([HEADER, ['Q1', 'CAP.E, LIT', '공공', '중', '서술형', '내용', 10]]));
    expect(r.sector).toBe('public');
    expect(r.competencyCodes).toEqual(['CAP.E', 'LIT']);
    expect(r.category).toBeNull();
    expect(r.grade).toBeNull();
  });

  it('분야 영문(private)도 허용, 비면 태그 규칙 후 common', () => {
    const header = [...HEADER, '태그'];
    const parsed = parseRows(sheetRows([
      header,
      ['', 'CAP.A', 'private', '하', '서술형', 'a', 1, ''],
      ['', 'CAP.A', '', '하', '서술형', 'b', 1, '민간'],
      ['', 'CAP.A', '', '하', '서술형', 'c', 1, ''],
    ]));
    expect(parsed.map(p => p.sector)).toEqual(['private', 'private', 'common']);
  });

  it('잘못된 분야는 행 오류', () => {
    const parsed = parseRows(sheetRows([
      HEADER,
      ['', 'CAP.A', '외계', '하', '서술형', 'bad', 1],
      ['', 'CAP.A', '공통', '하', '서술형', 'ok', 1],
    ]));
    expect(parsed).toHaveLength(1);
    expect((parsed as any)._warnings[0]).toMatch(/^2행: 분야가 올바르지 않습니다/);
  });

  it('알 수 없는 역량 코드는 _warnings 에 남기고 버린다', () => {
    const parsed = parseRows(sheetRows([HEADER, ['', 'CAP.E, ZZZ', '공통', '중', '서술형', '내용', 10]]));
    expect(parsed[0].competencyCodes).toEqual(['CAP.E']);
    expect((parsed as any)._warnings).toContain('행 2: 알 수 없는 역량 코드 ZZZ');
  });

  it('역량 코드는 3개까지만 받는다', () => {
    const parsed = parseRows(sheetRows([HEADER, ['', 'CAP.A,CAP.B,CAP.C,CAP.D', '공통', '중', '서술형', '내용', 10]]));
    expect(parsed[0].competencyCodes).toEqual(['CAP.A', 'CAP.B', 'CAP.C']);
  });

  it('옛 파일(카테고리·등급 열)도 읽는다 — 값은 유지, 잘못된 카테고리는 여전히 오류', () => {
    const old = ['문제코드', '카테고리*', '등급', '난이도*', '유형*', '문제내용*', '배점'];
    const parsed = parseRows(sheetRows([
      old,
      ['', '데이터분석', '블루', '중', '서술형', 'a', 5],
      ['', '엉뚱', '', '중', '서술형', 'b', 5],
    ]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].category).toBe('데이터분석');
    expect(parsed[0].grade).toBe('blue');
    expect(parsed[0].sector).toBe('common');
    expect(parsed[0].competencyCodes).toEqual([]);
    expect((parsed as any)._warnings[0]).toMatch(/카테고리가 올바르지 않습니다/);
  });

  it('헤더에 역량만 있어도 헤더로 인식한다', () => {
    const parsed = parseRows(sheetRows([['역량', '난이도', '유형', '문제내용'], ['CAP.A', '상', '서술형', '내용']]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].difficulty).toBe('hard');
  });
});
