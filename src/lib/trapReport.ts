// 응시자 리포트 — 판단력 문항 함정 발견표용 데이터 정리(순수 함수, 테스트 대상).
//
// 재료
//   - 문항의 answer_key.trap_check : 심어 둔 함정(유형·위치·틀림·바름)과 정상 정보
//   - answer_trap_checks.payload   : 채점 때 시스템이 대조한 결과(찾음·놓침·오탐·AI 교차 판단 불일치)
// 함정 내용은 정답이므로 이 화면은 평가자용이다(answer_trap_checks 는 평가자만 읽는다).
import {
  readTrapKey, TRAP_TYPE_ORDER, TRAP_TYPES, type TrapCheck, type TrapType,
} from '../../supabase/functions/_shared/judgmentTraps';

export interface TrapPayload {
  check: TrapCheck;
  total: number;
  disagreements?: { ai_only: string[]; system_only: string[] };
}

export interface TrapRow {
  id: string;
  type: TrapType;
  typeLabel: string;
  where: string;
  wrong: string;
  right: string;
  found: boolean;
  /** 응시자가 쓴 지적 줄(찾은 경우) */
  line?: string;
  /** 채점관 AI 판단이 시스템과 다름 — ai_only: AI 는 찾았다고 봄 / system_only: AI 는 못 찾았다고 봄 */
  review: 'ai_only' | 'system_only' | null;
}

export interface FalsePositiveRow { id: string; text: string; line: string }

export interface TrapQuestionReport {
  questionId: string;
  order: number;
  title: string;
  /** 아직 채점 전이면 null */
  graded: boolean;
  rows: TrapRow[];
  falsePositives: FalsePositiveRow[];
  found: number;
  total: number;
  reviewCount: number;
  notes: string[];
}

export interface TrapTypeStat { type: TrapType; label: string; found: number; total: number; probe: string }

/** 판단력 문항 하나 → 함정 발견표 한 장. answer_key 에 trap_check 가 없으면 null(판단력 문항 아님) */
export function buildTrapQuestion(
  q: { id: string; order: number; title: string; answer_key: unknown },
  payload: TrapPayload | null | undefined,
): TrapQuestionReport | null {
  const key = readTrapKey(q.answer_key);
  if (!key) return null;
  const check = payload?.check;
  const found = new Map((check?.detected ?? []).map((d) => [d.id, d.line]));
  const aiOnly = new Set(payload?.disagreements?.ai_only ?? []);
  const sysOnly = new Set(payload?.disagreements?.system_only ?? []);

  const rows: TrapRow[] = key.traps.map((t) => ({
    id: t.id,
    type: t.type,
    typeLabel: TRAP_TYPES[t.type].label,
    where: t.where,
    wrong: t.wrong,
    right: t.right,
    found: found.has(t.id),
    line: found.get(t.id),
    review: aiOnly.has(t.id) ? 'ai_only' : sysOnly.has(t.id) ? 'system_only' : null,
  }));
  const neText = new Map(key.nonErrors.map((n) => [n.id, n.text]));
  const falsePositives = (check?.false_positives ?? []).map((f) => ({ id: f.id, text: neText.get(f.id) ?? f.id, line: f.line }));

  const notes: string[] = [];
  if (check) {
    if (check.findings === 0) notes.push('지적으로 읽을 수 있는 줄이 없었습니다(제출 파일 없음·형식 다름).');
    if (check.unmatched) notes.push(`함정·정상 정보 어디에도 해당하지 않는 지적 ${check.unmatched}건 — 원 답안에서 표현 차이로 놓친 것이 없는지 확인하세요.`);
    if (check.copied) notes.push(`자료 원문을 덩어리째 옮긴 줄 ${check.copied}개는 지적으로 세지 않았습니다.`);
    if (check.over_reported) notes.push(`지적이 ${check.findings}줄로 지나치게 많아 정확성 점수를 0점 처리했습니다.`);
  }
  const reviewCount = rows.filter((r) => r.review).length;
  return {
    questionId: q.id, order: q.order, title: q.title, graded: !!check,
    rows, falsePositives,
    found: rows.filter((r) => r.found).length, total: rows.length,
    reviewCount, notes,
  };
}

/** 채점된 판단력 문항 전체의 유형별 발견 현황(심은 적 없는 유형은 뺀다) */
export function trapTypeProfile(reports: TrapQuestionReport[]): TrapTypeStat[] {
  const acc = new Map<TrapType, { found: number; total: number }>();
  for (const r of reports) {
    if (!r.graded) continue;
    for (const row of r.rows) {
      const a = acc.get(row.type) ?? { found: 0, total: 0 };
      a.total++;
      if (row.found) a.found++;
      acc.set(row.type, a);
    }
  }
  return TRAP_TYPE_ORDER.filter((t) => acc.has(t)).map((t) => ({
    type: t, label: TRAP_TYPES[t].label, probe: TRAP_TYPES[t].probe, ...acc.get(t)!,
  }));
}

/** 면접에서 확인할 유형 — 하나도 못 찾은 유형 먼저, 그다음 일부만 찾은 유형 */
export function missedTypes(profile: TrapTypeStat[]): TrapTypeStat[] {
  return profile
    .filter((p) => p.found < p.total)
    .sort((a, b) => a.found / a.total - b.found / b.total || TRAP_TYPE_ORDER.indexOf(a.type) - TRAP_TYPE_ORDER.indexOf(b.type));
}

/**
 * 지적 줄 보기 좋게: 제출 형식(| 번호 | 위치 | 문제 부분(인용) | 무엇이 문제인가 | 근거 | 수정안 |)이면
 * 인용과 응시자 설명을 나눠 돌려준다. 형식이 다르면 원문 그대로.
 */
export function splitFindingLine(line: string): { quote: string; note: string } | { raw: string } {
  const t = line.trim();
  if (!t.startsWith('|')) return { raw: t };
  const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  if (cells.length < 4 || !cells[2]) return { raw: t };
  const blank = (x?: string) => !x || x === '-' || x === '–';
  const note = [blank(cells[3]) ? '' : cells[3], blank(cells[5]) ? '' : `수정: ${cells[5]}`].filter(Boolean).join(' · ');
  return { quote: cells[2], note };
}
