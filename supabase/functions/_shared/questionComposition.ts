// 시험 구성 요약 계산(순수 모듈, 외부 의존성 없음 — Deno·Vite 공용).
// 문항 행(DB 행 또는 toLegacyQuestion 결과)을 CompositionItem 으로 줄이고,
// 유형·축·분야·난이도·판단 지점 분포와 경고(빈 축·미분류·카드 중복)를 계산한다.
// 경고는 안내일 뿐 저장·생성을 막지 않는다.
import { AXIS_ORDER, JUDGMENT_POINT_LABELS, parseSector, primaryAxis } from './questionTaxonomy.ts';
import type { Axis, JudgmentPoint, Sector } from './questionTaxonomy.ts';

type Difficulty = 'easy' | 'medium' | 'hard';

const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];
const SECTORS: readonly Sector[] = ['common', 'public', 'private'];
const JUDGMENT_POINTS = Object.keys(JUDGMENT_POINT_LABELS) as JudgmentPoint[];

export interface CompositionItem {
  id: string;
  type: string;
  points: number;
  difficulty: Difficulty;
  sector: Sector | null;
  axis: Axis | null;
  judgmentPoints: JudgmentPoint[];
  card: string | null;
}

export type CompositionWarning =
  | { kind: 'empty_axis'; axes: Axis[] }
  | { kind: 'unclassified'; count: number }
  | { kind: 'duplicate_card'; cards: string[] };

export interface CompositionSummary {
  count: number;
  totalPoints: number;
  byType: Record<string, number>;
  byAxis: Record<Axis, { count: number; points: number }>;
  bySector: Record<Sector, number>;
  byDifficulty: Record<Difficulty, number>;
  byJudgmentPoint: Record<JudgmentPoint, number>;
  unclassified: number;
  warnings: CompositionWarning[];
}

/** DB 행이든 toLegacyQuestion 결과든 받는다. 분류가 없으면 axis·sector 는 null. */
export function toCompositionItem(row: any): CompositionItem {
  const meta = row?.answer_key?.meta ?? {};
  const links: any[] = Array.isArray(row?.question_competencies) ? row.question_competencies : [];
  const competencies = links
    .map((l) => ({ code: l?.competencies?.code, weight: l?.weight }))
    .filter((c): c is { code: string; weight: number | undefined } => typeof c.code === 'string');
  const rawPoints = row?.max_score ?? row?.points ?? 0;
  const points = typeof rawPoints === 'number' && Number.isFinite(rawPoints) ? rawPoints : 0;
  const jps: unknown[] = Array.isArray(meta.judgment_points) ? meta.judgment_points : [];
  return {
    id: String(row?.id ?? ''),
    type: String(row?.type ?? ''),
    points,
    difficulty: DIFFICULTIES.includes(row?.difficulty) ? row.difficulty : 'medium',
    sector: parseSector(meta.sector),
    axis: primaryAxis(meta.axis, competencies),
    judgmentPoints: jps.filter((c): c is JudgmentPoint => JUDGMENT_POINTS.includes(c as JudgmentPoint)),
    card: typeof meta.card === 'string' ? meta.card : null,
  };
}

export function summarizeComposition(items: CompositionItem[]): CompositionSummary {
  const byType: Record<string, number> = {};
  const byAxis = Object.fromEntries(AXIS_ORDER.map((a) => [a, { count: 0, points: 0 }])) as CompositionSummary['byAxis'];
  const bySector = Object.fromEntries(SECTORS.map((s) => [s, 0])) as CompositionSummary['bySector'];
  const byDifficulty = Object.fromEntries(DIFFICULTIES.map((d) => [d, 0])) as CompositionSummary['byDifficulty'];
  const byJudgmentPoint = Object.fromEntries(JUDGMENT_POINTS.map((j) => [j, 0])) as CompositionSummary['byJudgmentPoint'];
  const cardCounts = new Map<string, number>();
  let totalPoints = 0;
  let unclassified = 0;

  for (const it of items) {
    totalPoints += it.points;
    byType[it.type] = (byType[it.type] ?? 0) + 1;
    byDifficulty[it.difficulty] += 1;
    for (const j of it.judgmentPoints) byJudgmentPoint[j] += 1;
    if (it.card) cardCounts.set(it.card, (cardCounts.get(it.card) ?? 0) + 1);
    if (it.axis === null || it.sector === null) {
      unclassified += 1;
      continue;
    }
    byAxis[it.axis].count += 1;
    byAxis[it.axis].points += it.points;
    bySector[it.sector] += 1;
  }

  const warnings: CompositionWarning[] = [];
  const emptyAxes = AXIS_ORDER.filter((a) => byAxis[a].count === 0);
  if (items.length > 0 && emptyAxes.length > 0) warnings.push({ kind: 'empty_axis', axes: [...emptyAxes] });
  if (unclassified > 0) warnings.push({ kind: 'unclassified', count: unclassified });
  const dupCards = [...cardCounts].filter(([, n]) => n >= 2).map(([c]) => c).sort();
  if (dupCards.length > 0) warnings.push({ kind: 'duplicate_card', cards: dupCards });

  return { count: items.length, totalPoints, byType, byAxis, bySector, byDifficulty, byJudgmentPoint, unclassified, warnings };
}
