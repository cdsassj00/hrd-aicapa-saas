// 통계 화면과 응시자 리포트가 같이 쓰는 작은 부품. 같은 값은 같은 모양·같은 말로 보인다.
import { CheckCircle2, MinusCircle } from 'lucide-react';
import { levelOf } from '@/lib/statsSummary';

/** 득점률 막대 한 가지 색(남색). 차트 색이 바뀌면 여기만 고친다 */
export const SCORE_COLOR = '#4f46e5';
export const SCORE_COLOR_SOFT = '#c7d2fe';

const exact = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;

/** 득점률 가로 막대 — 값과 수준(우수·보통·보완 필요)을 글자로 함께 적어 색에만 기대지 않는다 */
export function ScoreBar({ label, percent, hint }: { label: string; percent: number; hint?: string }) {
  const lv = levelOf(percent);
  return (
    <div title={`${label} · ${percent}%${hint ? ` · ${hint}` : ''}`}>
      <div className="mb-1 flex items-baseline gap-2 text-[12.5px]">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className={`shrink-0 text-[11px] ${lv.tone === 'low' ? 'text-amber-700' : 'text-muted-foreground'}`}>{lv.label}</span>
        <span className="w-12 shrink-0 text-right font-semibold tabular-nums">{percent}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted print:border" style={exact}>
        <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: SCORE_COLOR, ...exact }} />
      </div>
      {hint && <div className="mt-0.5 text-[10.5px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** 기준 충족 여부 — 아이콘 + 글자 */
export function PassChip({ pass, size = 'sm' }: { pass: boolean; size?: 'sm' | 'md' }) {
  const cls = size === 'md' ? 'px-2.5 py-1 text-[12.5px]' : 'px-2 py-0.5 text-[11px]';
  return pass ? (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 font-medium text-emerald-700 ring-1 ring-emerald-600/20 ${cls}`} style={exact}>
      <CheckCircle2 className="h-3.5 w-3.5" />기준 충족
    </span>
  ) : (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 font-medium text-slate-600 ring-1 ring-slate-400/25 ${cls}`} style={exact}>
      <MinusCircle className="h-3.5 w-3.5" />기준 미달
    </span>
  );
}
