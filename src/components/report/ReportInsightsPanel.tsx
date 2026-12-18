// 응시자 리포트 — 심화 분석 화면 부품
//   과정 역량 판정(6대 역량 × 행동 기준 4단계 + 근거) · AI 활용 역량 면접 가이드(질문 은행에서 선택) ·
//   근거 있는 강점/확인점 · 사고 과정 프로필.
// 판정 데이터는 report-insights 함수가 만든 저장본, 면접 질문은 고정 질문 은행(_shared/interviewBank.ts).
import { useState } from 'react';
import { Loader2, RefreshCw, Sparkles, CornerDownRight, ChevronDown, Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  BEHAVIORS, behaviorProfile, type ReportInsights, type EvidenceNote, type CompetencyJudgment,
} from '../../../supabase/functions/_shared/reportInsights';
import {
  INTERVIEW_BANK, CATEGORY_LABEL, selectInterview, type BankQuestion, type InterviewCategory,
} from '../../../supabase/functions/_shared/interviewBank';
import { RUBRIC_BY_CODE, LEVEL_LABEL, type Level } from '../../../supabase/functions/_shared/competencyRubric';
import { SCORE_COLOR } from './ReportParts';

const EXACT = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;
const LABEL = Object.fromEntries(BEHAVIORS.map((b) => [b.key, b.label])) as Record<string, string>;
const CAUTION = new Set(BEHAVIORS.filter((b) => b.caution).map((b) => b.key));
const compName = (code: string | null | undefined) => (code && RUBRIC_BY_CODE[code as keyof typeof RUBRIC_BY_CODE]?.name) || '';

/** 수준 표시 — 네 칸 중 채운 칸 수 + 글자(색에만 기대지 않는다) */
function LevelMeter({ level }: { level: Level }) {
  const tone = level >= 4 ? '#047857' : level === 3 ? SCORE_COLOR : level === 2 ? '#b45309' : '#b91c1c';
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={`${level}단계 ${LEVEL_LABEL[level]}`}>
      <span className="flex gap-0.5">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className="h-2.5 w-3.5 rounded-sm" style={{ background: n <= level ? tone : '#e2e8f0', ...EXACT }} />
        ))}
      </span>
      <span className="text-[12px] font-semibold" style={{ color: tone }}>{LEVEL_LABEL[level]}</span>
    </span>
  );
}

const SourceBadge = ({ source, refText }: { source: string; refText: string }) => (
  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600" style={EXACT}>
    {source}{refText ? ` · ${refText}` : ''}
  </span>
);

/** 분석이 아직 없을 때 — 만들기 버튼(인쇄에서는 숨김) */
export function InsightsGenerateCard({ busy, error, onGenerate }: { busy: boolean; error: string | null; onGenerate: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-5 py-5 print:hidden" data-testid="insights-generate">
      <div className="flex flex-wrap items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900"><Sparkles className="h-4 w-4 text-indigo-600" />AI 심화 분석</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
            결과물·답안·AI와 나눈 대화를 근거로 <b>6대 역량 과정 판정</b>과 <b>사고 과정 프로필</b>을 만듭니다. 면접 질문 순서도 이 판정에 맞춰 정해집니다. 20~40초 걸리고, 한 번 만들면 저장됩니다.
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

/** 과정 역량 판정 — 6대 역량을 행동 기준표로 판정, 근거와 기준 문장을 함께 */
export function CompetencyJudgments({ judgments }: { judgments: CompetencyJudgment[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!judgments.length) return null;
  return (
    <div className="mt-5" data-testid="report-judgments">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <p className="text-[13px] font-semibold text-slate-900">과정 관찰 판정</p>
        <p className="text-[11.5px] text-slate-500">대화·실행·결과물에서 관찰한 행동을 6대 역량 행동 기준(4단계)과 대조했습니다. 근거가 없는 역량은 판정하지 않습니다.</p>
      </div>
      <div className="overflow-hidden rounded-xl border">
        {judgments.map((j) => {
          const r = RUBRIC_BY_CODE[j.code];
          const isOpen = open === j.code;
          return (
            <div key={j.code} className="break-inside-avoid border-b px-4 py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-[150px] text-[13px] font-semibold text-slate-900">{r?.name ?? j.code}</span>
                <LevelMeter level={j.level} />
                <button type="button" onClick={() => setOpen(isOpen ? null : j.code)} className="ml-auto inline-flex items-center gap-0.5 text-[11px] text-slate-500 hover:text-slate-800 print:hidden" aria-expanded={isOpen}>
                  판정 기준 <ChevronDown className={`h-3 w-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
              </div>
              {j.rationale && <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-700">{j.rationale}</p>}
              <ul className="mt-2 space-y-1">
                {j.evidence.map((e, i) => (
                  <li key={i} className="flex items-start gap-2 text-[12px] leading-snug text-slate-600"><SourceBadge source={e.source} refText={e.ref} /><span>{e.text}</span></li>
                ))}
              </ul>
              {r && (
                <ol className={`mt-2.5 space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-[11.5px] ${isOpen ? '' : 'hidden'} print:hidden`} style={EXACT}>
                  {([4, 3, 2, 1] as Level[]).map((l) => (
                    <li key={l} className={l === j.level ? 'font-semibold text-slate-900' : 'text-slate-500'}>
                      {l}·{LEVEL_LABEL[l]} — {r.levels[l]}{l === j.level ? '  ◀ 이 응시자' : ''}
                    </li>
                  ))}
                </ol>
              )}
              {r && <p className="mt-1.5 hidden text-[11px] text-slate-500 print:block">기준({LEVEL_LABEL[j.level]}): {r.levels[j.level]}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const REASON_LABEL = { common: '공통', gap: '보완 확인', strength: '강점 확인' } as const;

/** 질문 카드 — 질문·확인할 점·꼬리 질문·답변 평가 기준(인쇄 시 체크·메모 칸) */
function QuestionCard({ q, index, badge, why }: { q: BankQuestion; index: number; badge?: string; why?: string }) {
  return (
    <li className="break-inside-avoid rounded-xl border px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-[#1e1b4b] px-2 py-0.5 text-[11px] font-bold tabular-nums text-white" style={EXACT}>Q{index}</span>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700" style={EXACT}>{CATEGORY_LABEL[q.category]}</span>
        {q.competency && <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200" style={EXACT}>{compName(q.competency)}</span>}
        {badge && <span className="ml-auto text-[11px] font-medium text-slate-500">{badge}</span>}
      </div>
      <p className="mt-2 text-[14.5px] font-semibold leading-snug text-slate-900">{q.question}</p>
      <p className="mt-1.5 text-[12px] leading-relaxed text-slate-500"><b className="font-semibold text-slate-600">확인할 점</b> {q.intent}</p>
      {why && <p className="mt-0.5 text-[12px] leading-relaxed text-indigo-700"><b className="font-semibold">이 지원자에게 묻는 이유</b> {why}</p>}
      {q.probes.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {q.probes.map((p, k) => (
            <li key={k} className="flex gap-1.5 text-[12.5px] text-slate-700"><CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />{p}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {([['우수', q.rubric.strong, 'emerald'], ['보통', q.rubric.adequate, 'slate'], ['미흡', q.rubric.weak, 'amber']] as const).map(([label, text, tone]) => (
          <div key={label} className={`rounded-lg px-3 py-2 text-[11.5px] leading-snug ${tone === 'emerald' ? 'bg-emerald-50 text-emerald-900' : tone === 'amber' ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-700'}`} style={EXACT}>
            <p className="mb-0.5 flex items-center gap-1 font-semibold"><span className="inline-block h-3 w-3 rounded-sm border border-current" />{label}</p>
            {text}
          </div>
        ))}
      </div>
      <p className="mt-2 hidden border-b border-dashed border-slate-300 pb-5 text-[11px] text-slate-400 print:block">면접관 메모</p>
    </li>
  );
}

/**
 * AI 활용 역량 면접 가이드 — 시험 과제를 다시 묻지 않고, 평소 AI 를 어떻게 배우고·고르고·맡기고·검증하고·지키는지 묻는다.
 * 질문은 고정 은행에서만 고르고(지원자 간 공정 비교), 과정 판정은 "무엇을 먼저 물을지"만 정한다.
 */
export function InterviewGuide({ judgments }: { judgments: CompetencyJudgment[] }) {
  const { goal, questions } = selectInterview(judgments);
  const [showBank, setShowBank] = useState(false);
  const byCategory = INTERVIEW_BANK.reduce<Record<string, BankQuestion[]>>((acc, q) => ((acc[q.category] ||= []).push(q), acc), {});
  return (
    <div data-testid="report-interview">
      <div className="mb-3 flex gap-2 rounded-xl bg-[#1e1b4b] px-4 py-3 text-[12.5px] leading-relaxed text-indigo-50" style={EXACT}>
        <Target className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <p><b className="text-white">이 면접의 목표</b> — {goal}</p>
      </div>
      <p className="mb-3 text-[11.5px] leading-relaxed text-slate-500">
        시험 과제(가상 데이터)를 다시 묻지 않습니다. 직무와 무관하게 통하는 AI 활용 역량을 묻고, 모든 지원자에게 같은 질문 은행을 씁니다.
        시험 결과는 어떤 질문을 먼저 할지만 정합니다. 답은 구체적인 경험(상황·한 일·결과)으로 듣습니다.
      </p>
      <ol className="space-y-3">
        {questions.map((q, i) => (
          <QuestionCard key={q.id} q={q} index={i + 1} badge={REASON_LABEL[q.reason]} why={q.reason === 'common' ? undefined : q.why} />
        ))}
      </ol>
      <button type="button" onClick={() => setShowBank((v) => !v)} className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-indigo-700 hover:underline print:hidden" aria-expanded={showBank}>
        질문 은행 전체 보기({INTERVIEW_BANK.length}문항) — 바꿔 물을 질문 고르기 <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showBank ? 'rotate-180' : ''}`} />
      </button>
      {showBank && (
        <div className="mt-3 space-y-4 print:hidden" data-testid="interview-bank">
          {(Object.keys(byCategory) as InterviewCategory[]).map((cat) => (
            <div key={cat}>
              <p className="mb-1.5 text-[12px] font-semibold text-slate-600">{CATEGORY_LABEL[cat]}</p>
              <ol className="space-y-2">
                {byCategory[cat].map((q) => <QuestionCard key={q.id} q={q} index={INTERVIEW_BANK.indexOf(q) + 1} />)}
              </ol>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 근거가 붙은 강점·확인할 점 */
export function EvidenceNotes({ strengths, risks }: { strengths: EvidenceNote[]; risks: EvidenceNote[] }) {
  if (!strengths.length && !risks.length) return null;
  const col = (title: string, items: EvidenceNote[], good: boolean) => (
    <div className={`rounded-xl border px-4 py-3 ${good ? 'border-emerald-200' : 'border-amber-200'}`}>
      <p className={`text-[12px] font-semibold ${good ? 'text-emerald-800' : 'text-amber-800'}`}>{title}</p>
      <ul className="mt-2 space-y-2">
        {items.map((n, i) => (
          <li key={i} className="text-[12.5px] leading-snug text-slate-700">
            {n.text}
            <span className="ml-1 text-[11px] text-slate-400">{[compName(n.competency), n.ref].filter(Boolean).join(' · ')}</span>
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
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-slate-600" style={EXACT}>턴 {m.turn}</span>
                      <span><b className="font-semibold">{LABEL[m.tag]}</b> — {m.note}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[12px] text-slate-500">AI 작업 공간을 쓰지 않아 대화 기반 프로필이 없습니다. 판정과 면접 질문은 답안·결과물을 근거로 만들었습니다.</p>
      )}
    </div>
  );
}
