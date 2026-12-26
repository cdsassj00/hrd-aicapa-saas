// 통계 화면과 응시자 리포트가 같이 쓰는 작은 부품. 같은 값은 같은 모양·같은 말로 보인다.
import { CheckCircle2, MinusCircle } from 'lucide-react';
import { levelOf } from '@/lib/statsSummary';

/** 파랑은 "지금 보고 있는 것"(고른 역량·내 점수)에만. 나머지 막대는 회색. 색이 바뀌면 여기만 고친다 */
export const SCORE_COLOR = '#235be3';
export const SCORE_COLOR_MID = '#a6b1c2';
export const SCORE_COLOR_SOFT = '#d6dce6';

const exact = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;

/** 득점률 가로 막대 — 값과 수준(우수·보통·보완 필요)을 글자로 함께 적어 색에만 기대지 않는다 */
export function ScoreBar({ label, percent, hint }: { label: string; percent: number; hint?: string }) {
  const lv = levelOf(percent);
  return (
    <div title={`${label} · ${percent}%${hint ? ` · ${hint}` : ''}`}>
      <div className="mb-1.5 flex items-baseline gap-2 text-[14px]">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className={`shrink-0 text-[12.5px] ${lv.tone === 'low' ? 'font-medium text-warning' : 'text-muted-foreground'}`}>{lv.label}</span>
        <span className="w-14 shrink-0 text-right font-semibold">{percent}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-secondary print:border" style={exact}>
        <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: SCORE_COLOR_MID, ...exact }} />
      </div>
      {hint && <div className="mt-1 text-[12px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** 기준 충족 여부 — 아이콘 + 글자 */
export function PassChip({ pass }: { pass: boolean }) {
  return pass ? (
    <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-success" style={exact}>
      <CheckCircle2 className="h-4 w-4" strokeWidth={1.8} />기준 충족
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted-foreground" style={exact}>
      <MinusCircle className="h-4 w-4" strokeWidth={1.8} />기준 미달
    </span>
  );
}
