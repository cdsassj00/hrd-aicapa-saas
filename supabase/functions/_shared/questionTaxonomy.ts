// 문항 분류 기준(순수 모듈, 외부 의존성 없음 — Deno·Vite 공용).
// 축(Axis)은 저장하지 않고 도출한다(설계 §5-1): meta.axis 라벨이 있으면 그것,
// 없으면 6대 역량 연결(question_competencies)에서 가중치 최대 역량의 축.
// 문항에는 등급을 두지 않는다. 난이도는 easy/medium/hard 만 쓴다.

import { TRAP_TYPES, type TrapType } from './judgmentTraps.ts';

export type CompetencyCode = 'CAP.A' | 'CAP.B' | 'CAP.C' | 'CAP.D' | 'CAP.E' | 'CAP.F' | 'LIT';

export const COMPETENCY_CODES: readonly CompetencyCode[] = ['CAP.A', 'CAP.B', 'CAP.C', 'CAP.D', 'CAP.E', 'CAP.F', 'LIT'];

export const COMPETENCY_LABELS: Record<CompetencyCode, string> = {
  'CAP.A': '자기주도 과업완수',
  'CAP.B': '과업 구조화',
  'CAP.C': '업무 자동화',
  'CAP.D': '산출물 재현·변환',
  'CAP.E': '비판적 검증',
  'CAP.F': '전략기획·커뮤니케이션',
  LIT: 'AI 리터러시',
};

export type Axis = 'context' | 'judgment' | 'execution' | 'completion' | 'improvement';

export const AXIS_ORDER: readonly Axis[] = ['context', 'judgment', 'execution', 'completion', 'improvement'];

export const AXIS_LABELS: Record<Axis, string> = {
  context: '맥락 설계',
  judgment: '판단·검증',
  execution: '실행·자동화',
  completion: '과업 완수',
  improvement: '개선 기획',
};

export type Sector = 'common' | 'public' | 'private';

export const SECTOR_LABELS: Record<Sector, string> = {
  common: '공통',
  public: '공공',
  private: '민간',
};

export type JudgmentPoint = 'source_check' | 'rule_conflict' | 'method_choice' | 'stop_scope' | 'responsibility';

export const JUDGMENT_POINT_LABELS: Record<JudgmentPoint, string> = {
  source_check: '자료 대조',
  rule_conflict: '조직 규정',
  method_choice: '방법 선택',
  stop_scope: '멈춤·범위',
  responsibility: '공개·책임',
};

const AXIS_BY_COMPETENCY: Record<CompetencyCode, Axis> = {
  'CAP.B': 'context',
  LIT: 'context',
  'CAP.E': 'judgment',
  'CAP.C': 'execution',
  'CAP.D': 'execution',
  'CAP.A': 'completion',
  'CAP.F': 'improvement',
};

export function isCompetencyCode(v: unknown): v is CompetencyCode {
  return typeof v === 'string' && (COMPETENCY_CODES as readonly string[]).includes(v);
}

export function axisOfCompetency(code: string): Axis | null {
  return isCompetencyCode(code) ? AXIS_BY_COMPETENCY[code] : null;
}

export function axisFromLabel(label: unknown): Axis | null {
  if (typeof label !== 'string') return null;
  return AXIS_ORDER.find((a) => AXIS_LABELS[a] === label) ?? null;
}

export function primaryAxis(
  metaAxis: unknown,
  competencies: { code: string; weight?: number | null }[],
): Axis | null {
  const fromLabel = axisFromLabel(metaAxis);
  if (fromLabel) return fromLabel;
  let best: Axis | null = null;
  let bestWeight = -Infinity;
  for (const c of competencies) {
    const axis = axisOfCompetency(c.code);
    if (!axis) continue;
    const w = c.weight ?? 1;
    if (w > bestWeight) {
      best = axis;
      bestWeight = w;
    }
  }
  return best;
}

/** 주 역량 코드: 가중치가 가장 큰 유효 역량의 코드(동률이면 먼저 온 것). primaryAxis 와 같은 규칙. */
export function primaryCompetencyCode(
  competencies: { code: string; weight?: number | null }[],
): CompetencyCode | null {
  let best: CompetencyCode | null = null;
  let bestWeight = -Infinity;
  for (const c of competencies) {
    if (!isCompetencyCode(c.code)) continue;
    const w = c.weight ?? 1;
    if (w > bestWeight) {
      best = c.code;
      bestWeight = w;
    }
  }
  return best;
}

export function parseSector(v: unknown): Sector | null {
  return v === 'common' || v === 'public' || v === 'private' ? v : null;
}

export function sectorFromInput(input: { sector?: unknown; tags?: unknown }): Sector {
  const explicit = parseSector(input.sector);
  if (explicit) return explicit;
  const tags = Array.isArray(input.tags) ? input.tags : [];
  if (tags.includes('공공')) return 'public';
  if (tags.includes('민간')) return 'private';
  return 'common';
}

const JUDGMENT_POINTS = Object.keys(JUDGMENT_POINT_LABELS) as JudgmentPoint[];

/** 저장·업로드 공용: 입력에서 유효한 분류 메타만 골라 담는다. */
export function classificationMeta(input: {
  sector?: unknown;
  tags?: unknown;
  trap_types?: unknown;
  judgment_points?: unknown;
  card?: unknown;
}): { sector: Sector; trap_types?: TrapType[]; judgment_points?: JudgmentPoint[]; card?: string } {
  const out: { sector: Sector; trap_types?: TrapType[]; judgment_points?: JudgmentPoint[]; card?: string } = {
    sector: sectorFromInput(input),
  };
  if (Array.isArray(input.trap_types)) {
    const v = input.trap_types.filter((t): t is TrapType => typeof t === 'string' && Object.prototype.hasOwnProperty.call(TRAP_TYPES, t));
    if (v.length > 0) out.trap_types = v;
  }
  if (Array.isArray(input.judgment_points)) {
    const v = input.judgment_points.filter((t): t is JudgmentPoint => JUDGMENT_POINTS.includes(t as JudgmentPoint));
    if (v.length > 0) out.judgment_points = v;
  }
  if (typeof input.card === 'string' && input.card.trim() !== '') out.card = input.card.trim();
  return out;
}
