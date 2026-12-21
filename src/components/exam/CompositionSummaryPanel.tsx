import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { CompositionSummary } from '@/lib/questionComposition';
import { AXIS_LABELS, AXIS_ORDER, JUDGMENT_POINT_LABELS, SECTOR_LABELS } from '@/lib/questionTaxonomy';
import type { JudgmentPoint, Sector } from '@/lib/questionTaxonomy';
import { difficultyLabels, questionTypeLabels } from '@/components/question-bank/questionTypes';

const SECTOR_ORDER: Sector[] = ['common', 'public', 'private'];
const DIFFICULTY_ORDER = ['easy', 'medium', 'hard'] as const;

function Row({ label, items }: { label: string; items: string[] }) {
  return (
    <div className="flex gap-2">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <div className="flex flex-wrap gap-x-3">
        {items.map((t) => (
          <span key={t}>{t}</span>
        ))}
      </div>
    </div>
  );
}

export default function CompositionSummaryPanel({ summary, className }: { summary: CompositionSummary; className?: string }) {
  const head = `구성 요약 — ${summary.count}문항 · ${summary.totalPoints}점`;
  if (summary.count === 0) {
    return (
      <div className={cn('space-y-1 rounded-md border bg-muted/30 p-3 text-[12px]', className)}>
        <div className="font-medium">{head}</div>
        <div className="text-muted-foreground">문항을 고르면 구성이 보입니다</div>
      </div>
    );
  }

  const typeLabels = questionTypeLabels as Record<string, string>;
  const typeKeys = [
    ...Object.keys(typeLabels).filter((k) => (summary.byType[k] ?? 0) > 0),
    ...Object.keys(summary.byType).filter((k) => !(k in typeLabels) && summary.byType[k] > 0),
  ];
  const types = typeKeys.map((k) => `${typeLabels[k] ?? k} ${summary.byType[k]}`);
  const axes = AXIS_ORDER.map((a) => {
    const { count, points } = summary.byAxis[a];
    if (count === 0) return `${AXIS_LABELS[a]} 0`;
    const pct = summary.totalPoints > 0 ? Math.round((points / summary.totalPoints) * 100) : 0;
    return `${AXIS_LABELS[a]} ${count}(${pct}%)`;
  });
  const sectors = SECTOR_ORDER.map((s) => `${SECTOR_LABELS[s]} ${summary.bySector[s]}`);
  const difficulties = DIFFICULTY_ORDER.map((d) => `${difficultyLabels[d]} ${summary.byDifficulty[d]}`);
  const judgments = (Object.keys(JUDGMENT_POINT_LABELS) as JudgmentPoint[])
    .filter((j) => summary.byJudgmentPoint[j] > 0)
    .map((j) => `${JUDGMENT_POINT_LABELS[j]} ${summary.byJudgmentPoint[j]}`);

  const warnings: ReactNode[] = summary.warnings.map((w) => {
    if (w.kind === 'empty_axis') return `⚠ ${w.axes.map((a) => AXIS_LABELS[a]).join('·')} 축 문항이 없습니다`;
    if (w.kind === 'unclassified') return `⚠ 미분류(역량·분야 없음) ${w.count}문항`;
    return `⚠ 같은 설계 카드의 문항이 함께 들어 있습니다: ${w.cards.join(', ')}`;
  });

  return (
    <div className={cn('space-y-1 rounded-md border bg-muted/30 p-3 text-[12px]', className)}>
      <div className="font-medium">{head}</div>
      <Row label="유형" items={types} />
      <Row label="역량 축" items={axes} />
      <Row label="분야" items={sectors} />
      <Row label="난이도" items={difficulties} />
      {judgments.length > 0 && <Row label="판단 지점" items={judgments} />}
      {warnings.length > 0 && (
        <div className="space-y-0.5 pt-1 text-warning">
          {warnings.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}
    </div>
  );
}
