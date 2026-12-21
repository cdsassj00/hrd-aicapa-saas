import * as XLSX from 'xlsx';
import { SECTOR_LABELS, classificationMeta, isCompetencyCode, type CompetencyCode, type Sector } from './questionTaxonomy';

export interface ParsedAttachment {
  name: string;
  url: string;
  path?: string;
}

export interface ParsedQuestion {
  code: string | null;
  /** 옛 파일의 카테고리 — 있으면 검증해 answer_key 에 그대로 남긴다(필수 아님). */
  category: string | null;
  grade: string | null;
  competencyCodes: CompetencyCode[];
  sector: Sector;
  /** 분야 칸에 값이 있었는지. 덮어쓰기에서 기존 분야를 바꿔도 되는 경우는 이때뿐이다(칸이 비면 sector 는 태그 규칙·common 으로 채운 값). */
  sectorExplicit: boolean;
  difficulty: string;
  type: string;
  content: string;
  max_score: number;
  tags: string[];
  allow_file_upload: boolean;
  options: { id: string; text: string; is_correct: boolean }[] | null;
  correct_answer: string | null;
  order_num: number;
  attachments: ParsedAttachment[];
}


const VALID_CATEGORIES = ['생성형AI활용', '데이터분석', '서비스구현'];
const VALID_GRADES = ['green', 'blue', 'black', '전문인재'];
const VALID_DIFFICULTIES = ['easy', 'medium', 'hard'];
const VALID_TYPES = ['essay', 'short_answer', 'multiple_choice', 'file_upload', 'work_based'];

const DIFFICULTY_MAP: Record<string, string> = {
  '상': 'hard', '중': 'medium', '하': 'easy',
  hard: 'hard', medium: 'medium', easy: 'easy',
};

const TYPE_MAP: Record<string, string> = {
  '서술형': 'essay', '단답형': 'short_answer', '객관식': 'multiple_choice',
  '실기형': 'file_upload', '작업형': 'work_based',
  // English aliases
  essay: 'essay', short_answer: 'short_answer', multiple_choice: 'multiple_choice',
  file_upload: 'file_upload', work_based: 'work_based',
  // Legacy aliases (auto-correct)
  practical: 'file_upload', task: 'work_based',
};

// 한글 라벨(공통/공공/민간)과 저장값(common/public/private) 모두 허용 — 분류 기준 모듈에서 파생.
const SECTOR_MAP: Record<string, Sector> = Object.fromEntries(
  (Object.keys(SECTOR_LABELS) as Sector[]).flatMap(k => [[SECTOR_LABELS[k], k], [k, k]]),
);

const MAX_COMPETENCIES = 3;

const GRADE_MAP: Record<string, string> = {
  '그린': 'green', '블루': 'blue', '블랙': 'black', '전문인재': '전문인재',
  green: 'green', blue: 'blue', black: 'black',
};

/** 파싱된 행 → questions.answer_key(신규 등록용). 분류는 meta.sector 에만 둔다. */
export function buildAnswerKey(q: Pick<ParsedQuestion, 'category' | 'grade' | 'tags' | 'options' | 'correct_answer' | 'allow_file_upload' | 'sector'>) {
  return {
    category: q.category ?? null,
    grade: q.grade ?? null,
    tags: q.tags ?? [],
    options: q.options ?? null,
    correct_answer: q.correct_answer ?? null,
    allow_file_upload: q.allow_file_upload ?? false,
    meta: { sector: q.sector } as Record<string, unknown>,
  };
}

/**
 * 같은 코드의 기존 문항을 덮어쓸 때의 answer_key. 기존 키(submission_slots·meta 의 trap_types/card/level 등)는 두고
 * 이 파일이 다루는 키만 바꾼다.
 * - category·grade: 파일에 값이 있을 때만 바꾼다.
 * - meta.sector: 분야 칸에 값이 있을 때만 바꾼다. 칸이 비면 기존 분야를 지키고, 기존에 분야가 없으면 태그 규칙·common 값을 쓴다.
 */
export function mergeAnswerKey(
  existing: Record<string, any> | null | undefined,
  q: Parameters<typeof buildAnswerKey>[0] & Pick<ParsedQuestion, 'sectorExplicit'>,
): Record<string, any> {
  const prev = existing ?? {};
  const { category, grade, meta: newMeta, ...newKeys } = buildAnswerKey(q);
  const prevMeta = prev.meta && typeof prev.meta === 'object' && !Array.isArray(prev.meta) ? prev.meta : {};
  return {
    ...prev,
    ...newKeys,
    ...(q.category ? { category } : {}),
    ...(q.grade ? { grade } : {}),
    meta: { ...prevMeta, ...(q.sectorExplicit || !prevMeta.sector ? newMeta : {}) },
  };
}

export function generateTemplate(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  const headers = [
    '문제코드', '역량', '분야', '난이도*', '유형*', '문제내용*', '배점',
    '태그', '파일업로드허용', '보기1', '보기2', '보기3', '보기4', '보기5', '정답',
    '첨부파일URL',
  ];

  const sample = [
    ['Q-001', 'CAP.E', '공통', '중', '서술형', 'AI 모델의 학습 과정을 설명하시오.', 10, 'AI,학습', '', '', '', '', '', '', '', ''],
    ['Q-002', 'CAP.B, CAP.C', '민간', '하', '객관식', '다음 중 데이터 전처리 방법이 아닌 것은?', 5, '데이터,전처리', '', '정규화', '표준화', '이상치 제거', '모델 학습', '', '4', ''],
    ['', 'LIT', '공공', '상', '단답형', 'REST API에서 리소스를 삭제할 때 사용하는 HTTP 메서드는?', 5, 'API,REST', '', '', '', '', '', '', 'DELETE', ''],
    ['Q-003', 'CAP.A', '민간', '중', '실기형', '주어진 데이터셋을 분석하여 보고서를 작성하시오.', 20, '실기,분석', 'O', '', '', '', '', '', '', 'https://example.com/dataset.csv'],
    ['Q-004', 'CAP.D', '공통', '상', '작업형', '제공된 스펙에 따라 REST API 엔드포인트를 구현하고, 결과 파일(zip)을 업로드하시오.', 30, '작업형,API,실습', 'O', '', '', '', '', '', '', 'https://example.com/spec.pdf, https://example.com/starter.zip'],
  ];

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sample]);

  // Column widths
  ws['!cols'] = [
    { wch: 12 }, { wch: 16 }, { wch: 8 }, { wch: 8 }, { wch: 10 }, { wch: 40 }, { wch: 6 },
    { wch: 15 }, { wch: 12 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 8 },
    { wch: 40 },
  ];


  XLSX.utils.book_append_sheet(wb, ws, '문제은행');

  // 안내 시트 (작업형/실기형 첨부 안내)
  const guide = [
    ['문제은행 일괄 업로드 가이드'],
    [''],
    ['■ 문제코드: 비워두면 매번 신규 등록. 코드를 적으면 같은 코드의 기존 문제를 본문/배점/태그/보기/첨부 등 필드 덮어쓰기(시험 연결과 응시 기록은 보존, 기존 분류 메타의 다른 항목은 유지).'],

    ['■ 역량: 6대 역량 코드를 쉼표로 구분(최대 3개, 첫 번째가 주 역량). CAP.A 자기주도 과업완수 | CAP.B 과업 구조화 | CAP.C 업무 자동화 | CAP.D 산출물 재현·변환 | CAP.E 비판적 검증 | CAP.F 전략기획·커뮤니케이션 | LIT AI 리터러시. 비우면 구성 요약에서 미분류로 보입니다.'],
    ['■ 분야: 공통 / 공공 / 민간 (common / public / private 도 허용). 비우면 태그의 공공·민간을 보고, 없으면 공통.'],
    ['■ 유형(한글/영문 모두 허용): 서술형 essay / 단답형 short_answer / 객관식 multiple_choice / 실기형 file_upload / 작업형 work_based'],
    ['■ 파일업로드허용: O 또는 빈칸. 실기형/작업형은 보통 O.'],
    ['■ 첨부파일URL: 문제에 제공할 자료(스펙 문서, 데이터셋, 스타터 코드 등) 공개 URL. 쉼표(,)로 여러 개 입력 가능.'],
    ['  - 엑셀에는 바이너리 파일을 직접 넣을 수 없습니다. 미리 어딘가에 업로드하고 URL을 넣으세요.'],
    ['  - URL이 없으면 일괄 업로드 후 각 문제 편집창에서 "파일 추가"로 첨부할 수 있습니다.'],
    ['■ 객관식 정답: 1~5 (정답 보기 번호).'],
    ['■ 단답형 정답: 문자열(쉼표로 복수 정답 가능).'],
    ['■ 태그: 쉼표로 구분. 예) 2026상반기,그린-1차'],
  ];
  const gws = XLSX.utils.aoa_to_sheet(guide);
  gws['!cols'] = [{ wch: 110 }];
  XLSX.utils.book_append_sheet(wb, gws, '가이드');

  return wb;
}

export function downloadTemplate() {
  const wb = generateTemplate();
  XLSX.writeFile(wb, '문제은행_템플릿.xlsx');
}

/** 시트의 행(첫 행 = 헤더)을 문항으로 바꾼다. 행 오류가 일부면 `_warnings` 에 담아 돌려주고, 전부면 던진다. */
export function parseRows(rows: any[][]): ParsedQuestion[] {
  if (rows.length < 2) {
    throw new Error('데이터가 없습니다. 헤더 아래에 문제를 입력해 주세요.');
  }

  // Header-based column mapping (supports new template with 문제코드 + old template without it)
  const header = (rows[0] || []).map(c => String(c || '').trim());
  const findIdx = (...names: string[]) => {
    for (const n of names) {
      const i = header.findIndex(h => h === n || h === `${n}*`);
      if (i >= 0) return i;
    }
    return -1;
  };
  const hasHeader = header.some(h => h.includes('카테고리') || h.includes('문제내용') || h.includes('역량'));
  const idx = hasHeader ? {
    code: findIdx('문제코드'),
    cat: findIdx('카테고리'),
    comp: findIdx('역량'),
    sector: findIdx('분야'),
    grade: findIdx('등급'),
    diff: findIdx('난이도'),
    type: findIdx('유형'),
    content: findIdx('문제내용'),
    score: findIdx('배점'),
    tags: findIdx('태그'),
    fileUp: findIdx('파일업로드허용'),
    opt: [findIdx('보기1'), findIdx('보기2'), findIdx('보기3'), findIdx('보기4'), findIdx('보기5')],
    ans: findIdx('정답'),
    att: findIdx('첨부파일URL'),
  } : {
    // Legacy positional (no 문제코드 column)
    code: -1, comp: -1, sector: -1, cat: 0, grade: 1, diff: 2, type: 3, content: 4, score: 5,
    tags: 6, fileUp: 7, opt: [8, 9, 10, 11, 12], ans: 13, att: 14,
  };
  const getCell = (row: any[], i: number) => i >= 0 ? row[i] : undefined;

  const questions: ParsedQuestion[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every(c => !c)) continue; // skip empty rows
    // Skip guidance row (legacy templates that still have hint row)
    if (i === 1 && typeof row[0] === 'string' && row[0].includes('/')) continue;

    const rowNum = i + 1;
    const rawCode = String(getCell(row, idx.code) || '').trim();
    const rawCat = String(getCell(row, idx.cat) || '').trim();
    const rawComp = String(getCell(row, idx.comp) || '').trim();
    const rawSector = String(getCell(row, idx.sector) || '').trim();
    const rawGrade = String(getCell(row, idx.grade) || '').trim();
    const rawDiff = String(getCell(row, idx.diff) || '').trim();
    const rawType = String(getCell(row, idx.type) || '').trim();
    let content = String(getCell(row, idx.content) || '').trim();
    const maxScore = Number(getCell(row, idx.score)) || 10;
    const tagsStr = String(getCell(row, idx.tags) || '').trim();
    const fileUpload = String(getCell(row, idx.fileUp) || '').trim();
    const attachmentsStr = String(getCell(row, idx.att) || '').trim();
    const attachments: ParsedAttachment[] = attachmentsStr
      ? attachmentsStr.split(',').map(s => s.trim()).filter(Boolean).map(url => {
          let name = url;
          try {
            const u = new URL(url);
            name = decodeURIComponent(u.pathname.split('/').pop() || url);
          } catch {}
          return { name, url };
        })
      : [];

    // 카테고리·등급은 더 이상 필수가 아니다. 옛 파일에 값이 있으면 검증해서 그대로 남긴다.
    if (rawCat && !VALID_CATEGORIES.includes(rawCat)) {
      errors.push(`${rowNum}행: 카테고리가 올바르지 않습니다 (${rawCat})`);
      continue;
    }
    if (!content) {
      errors.push(`${rowNum}행: 문제 내용이 비어 있습니다`);
      continue;
    }

    const difficulty = DIFFICULTY_MAP[rawDiff];
    if (!difficulty) {
      errors.push(`${rowNum}행: 난이도가 올바르지 않습니다 (${rawDiff})`);
      continue;
    }

    const type = TYPE_MAP[rawType];
    if (!type) {
      errors.push(`${rowNum}행: 유형이 올바르지 않습니다 (${rawType})`);
      continue;
    }

    const grade = rawGrade ? (GRADE_MAP[rawGrade] || null) : null;
    if (rawGrade && !grade) {
      errors.push(`${rowNum}행: 등급이 올바르지 않습니다 (${rawGrade})`);
      continue;
    }

    const tags = tagsStr ? tagsStr.split(',').map(t => t.trim()).filter(Boolean) : [];

    const tagSector = classificationMeta({ tags }).sector;
    let sector: Sector | undefined;
    if (rawSector) {
      sector = SECTOR_MAP[rawSector];
      if (!sector) {
        errors.push(`${rowNum}행: 분야가 올바르지 않습니다 (${rawSector}) — 공통/공공/민간 중 하나`);
        continue;
      }
    }

    // 역량: 쉼표로 구분, 알 수 없는 코드는 경고 후 버린다. 최대 3개.
    const competencyCodes: CompetencyCode[] = [];
    for (const code of rawComp.split(',').map(c => c.trim()).filter(Boolean)) {
      if (!isCompetencyCode(code)) {
        warnings.push(`행 ${rowNum}: 알 수 없는 역량 코드 ${code}`);
      } else if (!competencyCodes.includes(code) && competencyCodes.length < MAX_COMPETENCIES) {
        competencyCodes.push(code);
      }
    }

    let options: { id: string; text: string; is_correct: boolean }[] | null = null;
    let correct_answer: string | null = String(getCell(row, idx.ans) || '').trim() || null;

    if (type === 'multiple_choice') {
      const correctNum = correct_answer ? parseInt(correct_answer) : -1;
      const opts: { id: string; text: string; is_correct: boolean }[] = [];
      for (let j = 0; j < 5; j++) {
        const text = String(getCell(row, idx.opt[j]) || '').trim();
        if (text) opts.push({ id: crypto.randomUUID(), text, is_correct: (j + 1) === correctNum });
      }

      // Fallback: content에 A) B) C) D) 또는 A. B. C. D. 패턴이 있으면 추출
      if (opts.length < 2) {
        const abcdPattern = /^([A-Da-d])[).]\s*(.+)$/;
        const lines = content.split('\n').map(l => l.trim()).filter(Boolean);
        const extracted: { label: string; text: string }[] = [];
        for (const line of lines) {
          const m = line.match(abcdPattern);
          if (m) extracted.push({ label: m[1].toUpperCase(), text: m[2].trim() });
        }
        if (extracted.length >= 2) {
          const correctLabel = correct_answer?.toUpperCase() || '';
          extracted.forEach(ex => {
            opts.push({ id: crypto.randomUUID(), text: ex.text, is_correct: ex.label === correctLabel });
          });
          // content에서 보기 제거하여 문제 본문만 남김
          const cleanedLines = lines.filter(l => !abcdPattern.test(l));
          content = cleanedLines.join('\n').trim();
        }
      }

      if (opts.length < 2) {
        errors.push(`${rowNum}행: 객관식 문제는 보기가 최소 2개 필요합니다`);
        continue;
      }
      options = opts;
    }

    questions.push({
      code: rawCode || null,
      category: rawCat || null,
      competencyCodes,
      sector: sector ?? tagSector,
      sectorExplicit: !!sector,
      grade,
      difficulty,
      type,
      content,
      max_score: maxScore,
      tags,
      allow_file_upload: fileUpload === 'O' || fileUpload === 'o',
      options,
      correct_answer,
      order_num: 1,
      attachments,
    });

  }

  if (errors.length > 0 && questions.length === 0) {
    throw new Error(`모든 행에 오류가 있습니다:\n${errors.join('\n')}`);
  }

  const notes = [...errors, ...warnings];
  if (notes.length > 0) {
    // Partial success — _warnings 는 행 오류 + 경고 전체, _rowErrors 는 건너뛴 행의 오류만.
    (questions as any)._warnings = notes;
    (questions as any)._rowErrors = errors;
  }

  return questions;
}

export function parseFile(file: File): Promise<ParsedQuestion[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target!.result as ArrayBuffer);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });
        resolve(parseRows(rows));
      } catch (err: any) {
        reject(new Error(`파일 파싱 실패: ${err.message}`));
      }
    };
    reader.onerror = () => reject(new Error('파일 읽기 실패'));
    reader.readAsArrayBuffer(file);
  });
}
