// 응시자 리포트 — AI 심화 분석 화면 부품: 면접 질문 가이드 · 사고 과정 프로필 · 근거 있는 강점/확인점.
// 데이터는 report-insights 함수가 만든 저장본(report_insights.payload). 계산·정의는 _shared/reportInsights.ts.
import { Loader2, RefreshCw, Sparkles, CornerDownRight, Quote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  BEHAVIORS, behaviorProfile, type ReportInsights, type EvidenceNote,
} from '../../../supabase/functions/_shared/reportInsights';
import { SCORE_COLOR } from './ReportParts';

const EXACT = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;
const LABEL = Object.fromEntries(BEHAVIORS.map((b) => [b.key, b.label])) as Record<string, string>;
const CAUTION = new Set(BEHAVIORS.filter((b) => b.caution).map((b) => b.key));

const TurnBadge = ({ turn }: { turn: number | null }) =>
  turn ? <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-slate-600" style={EXACT}>턴 {turn}</span> : null;

/** 분석이 아직 없을 때 — 만들기 버튼(인쇄에서는 숨김) */
export function InsightsGenerateCard({ busy, error, onGenerate }: { busy: boolean; error: string | null; onGenerate: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-5 py-5 print:hidden" data-testid="insights-generate">
      <div className="flex flex-wrap items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900"><Sparkles className="h-4 w-4 text-indigo-600" />AI 심화 분석</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
            AI와 나눈 대화·답안·점수를 근거로 <b>면접 질문 가이드</b>와 <b>사고 과정 프로필</b>을 만듭니다. 20~40초 걸리고, 한 번 만들면 저장됩니다.
          </p>
        </div>
        <Button onClick={onGenerate} disabled={busy} className="gap-1.5">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? '분석 중…' : '분석 만들기'}
        </Button>
      </div>
      {error && <p className="mt-3 text-[12px] text-destructive">{error}</p>}
    </div>
  );
}

/** 분석 머리 — 언제 만들었는지와 다시 만들기 */
export function InsightsMeta({ createdAt, busy, onRefresh }: { createdAt: string; busy: boolean; onRefresh: () => void }) {
  return (
    <div className="mb-3 flex items-center gap-2 text-[11px] text-slate-500">
      <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
      AI 분석 · {new Date(createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
      <button type="button" onClick={onRefresh} disabled={busy} className="ml-auto inline-flex items-center gap-1 rounded border px-2 py-0.5 hover:bg-slate-50 disabled:opacity-50 print:hidden">
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}다시 만들기
      </button>
    </div>
  );
}

/** 면접 질문 가이드 — 응시자별, 기록에 근거한 질문 */
export function InterviewGuide({ insights }: { insights: ReportInsights }) {
  return (
    <ol className="space-y-3" data-testid="report-interview">
      {insights.interview_questions.map((q, i) => (
        <li key={i} className="break-inside-avoid rounded-xl border px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-[#1e1b4b] px-2 py-0.5 text-[11px] font-bold tabular-nums text-white" style={EXACT}>Q{i + 1}</span>
            {q.competency && <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200" style={EXACT}>{q.competency}</span>}
          </div>
          <p className="mt-2 text-[14.5px] font-semibold leading-snug text-slate-900">{q.question}</p>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2">
            {q.intent && (<div><dt className="text-[11px] font-semibold text-slate-500">확인할 점</dt><dd className="mt-0.5 text-slate-700">{q.intent}</dd></div>)}
            <div>
              <dt className="text-[11px] font-semibold text-slate-500">근거</dt>
              <dd className="mt-0.5 flex gap-1.5 text-slate-700"><Quote className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />{q.evidence}</dd>
            </div>
          </dl>
          {q.listen_for.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-slate-500">좋은 답에서 들려야 할 것</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {q.listen_for.map((s, k) => <li key={k} className="rounded-md bg-emerald-50 px-2 py-0.5 text-[12px] text-emerald-800 ring-1 ring-emerald-200" style={EXACT}>{s}</li>)}
              </ul>
            </div>
          )}
          {q.follow_up && (
            <p className="mt-3 flex gap-1.5 text-[12.5px] text-slate-600"><CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" /><span><b className="font-semibold text-slate-700">꼬리 질문</b> {q.follow_up}</span></p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** 근거가 붙은 강점·확인할 점(어느 턴에서 보였는지) */
export function EvidenceNotes({ strengths, risks }: { strengths: EvidenceNote[]; risks: EvidenceNote[] }) {
  if (!strengths.length && !risks.length) return null;
  const col = (title: string, items: EvidenceNote[], good: boolean) => (
    <div className={`rounded-xl border px-4 py-3 ${good ? 'border-emerald-200' : 'border-amber-200'}`}>
      <p className={`text-[12px] font-semibold ${good ? 'text-emerald-800' : 'text-amber-800'}`}>{title}</p>
      <ul className="mt-2 space-y-2">
        {items.map((n, i) => (
          <li key={i} className="flex items-start gap-2 text-[12.5px] leading-snug text-slate-700">
            <TurnBadge turn={n.turn} />
            <span className="min-w-0">{n.text}{n.competency && <span className="ml-1 text-[11px] text-slate-400">· {n.competency}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2" data-testid="report-evidence">
      {strengths.length > 0 && col('근거가 확인된 강점', strengths, true)}
      {risks.length > 0 && col('면접에서 확인할 점', risks, false)}
    </div>
  );
}

/** 사고 과정 프로필 — 행동 태그 횟수, 흐름, 결정적 장면 */
export function ProcessProfile({ insights }: { insights: ReportInsights }) {
  const p = behaviorProfile(insights);
  const max = Math.max(1, ...p.counts.map((c) => c.count));
  return (
    <div className="mt-4 rounded-xl border px-5 py-4" data-testid="report-process">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className="text-[13px] font-semibold text-slate-900">사고 과정 프로필</p>
        <p className="text-[11.5px] text-slate-500">AI에게 한 지시 {p.turnCount}턴을 행동으로 나눠 셌습니다 · 검증·수정이 들어간 턴 <b className="tabular-nums text-slate-700">{p.checkRate}%</b></p>
      </div>
      {insights.process_summary && <p className="mt-2 text-[12.5px] leading-relaxed text-slate-700">{insights.process_summary}</p>}

      {p.turnCount > 0 ? (
        <div className="mt-4 grid gap-6 sm:grid-cols-[1fr_1fr]">
          <ul className="space-y-1.5">
            {p.counts.map((c) => (
              <li key={c.key} className="grid grid-cols-[72px_1fr_24px] items-center gap-2 text-[12px]" title={BEHAVIORS.find((b) => b.key === c.key)?.desc}>
                <span className={c.caution ? 'text-amber-700' : 'text-slate-600'}>{c.label}</span>
                <span className="h-2 overflow-hidden rounded-full bg-slate-100" style={EXACT}>
                  <span className="block h-full rounded-full" style={{ width: `${(c.count / max) * 100}%`, background: c.caution ? '#d97706' : SCORE_COLOR, ...EXACT }} />
                </span>
                <span className="text-right tabular-nums text-slate-700">{c.count}</span>
              </li>
            ))}
          </ul>
          <div>
            <p className="text-[11px] font-semibold text-slate-500">흐름</p>
            <ol className="mt-1.5 flex flex-wrap gap-1">
              {p.sequence.map((s) => (
                <li key={s.turn} className={`rounded px-1.5 py-0.5 text-[11px] ring-1 ${s.key && CAUTION.has(s.key) ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-slate-50 text-slate-700 ring-slate-200'}`} style={EXACT}>
                  <span className="tabular-nums text-slate-400">{s.turn}</span> {s.key ? LABEL[s.key] : '–'}
                </li>
              ))}
            </ol>
            {insights.key_moments.length > 0 && (
              <>
                <p className="mt-4 text-[11px] font-semibold text-slate-500">결정적 장면</p>
                <ul className="mt-1.5 space-y-1.5">
                  {insights.key_moments.map((m, i) => (
                    <li key={i} className="flex items-start gap-2 text-[12px] leading-snug text-slate-700">
                      <TurnBadge turn={m.turn} />
                      <span><b className="font-semibold">{LABEL[m.tag]}</b> — {m.note}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[12px] text-slate-500">AI 작업 공간을 쓰지 않아 대화 기반 프로필이 없습니다. 면접 질문은 답안과 점수를 근거로 만들었습니다.</p>
      )}
    </div>
  );
}
