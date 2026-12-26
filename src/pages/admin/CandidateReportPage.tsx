import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Printer, MessageSquare, FileCheck2, ShieldCheck, TrendingUp, TrendingDown } from 'lucide-react';
import { RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, type BaseTickContentProps } from 'recharts';
import { ScoreBar, PassChip, SCORE_COLOR, SCORE_COLOR_SOFT } from '@/components/report/ReportParts';
import { ALERT_EVENT_LABEL_MAP } from '@/lib/alertEventTypes';
import { InsightsGenerateCard, InsightsMeta, InterviewGuide, EvidenceNotes, ProcessProfile, CompetencyJudgments } from '@/components/report/ReportInsightsPanel';
import { TrapFindings } from '@/components/report/TrapFindings';
import { buildTrapQuestion, type TrapPayload, type TrapQuestionReport } from '@/lib/trapReport';
import type { ReportInsights } from '../../../supabase/functions/_shared/reportInsights';
import {
  axisLabelLines, competencyScores, cohortStats, strengthsAndGaps, questionTitle, mcReportLine, mcLineText, rowScore, type McReportLine,
  type CompetencyInfo, type QuestionCompetency, type ReportQuestion,
} from '@/lib/candidateReport';

/** 레이더 축 이름 — 긴 역량명은 칸 밖으로 잘리므로 두 줄로 나눈다 */
function RadarLabel({ x = 0, y = 0, textAnchor, payload }: BaseTickContentProps) {
  const lines = axisLabelLines(String(payload?.value ?? ''));
  return (
    <text x={x} y={y} textAnchor={textAnchor} fontSize={10.5} fill="#475569">
      {lines.map((t, i) => <tspan key={i} x={x} dy={i === 0 ? 0 : 13}>{t}</tspan>)}
    </text>
  );
}

const TYPE_LABEL: Record<string, string> = {
  multiple_choice: '객관식', short_answer: '단답형', essay: '서술형',
  work_based: '실무형', file_upload: '파일 제출', practical: '실습형',
};

interface Row {
  id: string; order: number; title: string; type: string;
  points: number; score: number | null; feedback: string | null; answered: boolean;
  mc?: McReportLine;
}

interface ReportData {
  session: any; exam: any; name: string; email: string;
  member: any; gradeLevel: any; rows: Row[];
  comps: CompetencyInfo[]; links: QuestionCompetency[];
  cohort: number[]; events: Record<string, number>;
  agent: { turns: number; tokens: number; artifacts: number } | null;
  orgName: string;
  insights: { payload: ReportInsights; created_at: string } | null;
  /** 판단력 문항 함정 발견표(문항 순서). 판단력 문항이 없으면 빈 배열 */
  traps: TrapQuestionReport[];
}

const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '-');

export default function CandidateReportPage() {
  const { sessionId } = useParams();
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (sessionId) load(sessionId).then(setData).catch(e => setError(String(e?.message ?? e))); }, [sessionId]);

  // AI 심화 분석(면접 질문·사고 과정) — 저장본이 있으면 load 가 함께 읽고, 없으면 버튼으로 만든다
  const [insBusy, setInsBusy] = useState(false);
  const [insError, setInsError] = useState<string | null>(null);
  const generateInsights = async (refresh: boolean) => {
    if (!sessionId) return;
    setInsBusy(true);
    setInsError(null);
    try {
      const { data: res, error: err } = await supabase.functions.invoke('report-insights', { body: { session_id: sessionId, refresh } });
      const r = (res ?? {}) as { insights?: ReportInsights; created_at?: string; error?: string };
      if (err || !r.insights) {
        let msg = r.error;
        try { msg = msg ?? (await (err as { context?: Response })?.context?.json())?.error; } catch { /* 본문 없음 */ }
        throw new Error(msg || err?.message || '분석을 만들지 못했습니다.');
      }
      setData(d => (d ? { ...d, insights: { payload: r.insights!, created_at: r.created_at ?? new Date().toISOString() } } : d));
    } catch (e) {
      setInsError(e instanceof Error ? e.message : '분석을 만들지 못했습니다.');
    } finally {
      setInsBusy(false);
    }
  };

  const computed = useMemo(() => {
    if (!data) return null;
    const qs: ReportQuestion[] = data.rows.map(r => ({ id: r.id, points: r.points, score: r.score }));
    const comp = competencyScores(qs, data.links, data.comps);
    const sg = strengthsAndGaps(comp);
    const my = data.session.score_total != null ? Number(data.session.score_total) : null;
    const cohort = cohortStats(my, data.cohort);
    const earned = data.rows.reduce((a, r) => a + (r.score ?? 0), 0);
    const possible = data.rows.reduce((a, r) => a + r.points, 0);
    const ungraded = data.rows.filter(r => r.score == null).length;
    return { comp, sg, my, cohort, earned, possible, ungraded };
  }, [data]);

  if (error) return <div className="p-10 text-sm text-destructive">리포트를 불러오지 못했습니다: {error}</div>;
  if (!data || !computed) return <div className="p-10 text-sm text-muted-foreground">리포트를 만드는 중...</div>;

  const { session, exam } = data;
  const passScore = Number(exam.pass_score ?? 0);
  const { comp, sg, my, cohort, earned, possible, ungraded } = computed;
  const passed = my != null && my >= passScore;
  const eventTotal = Object.values(data.events).reduce((a, b) => a + b, 0);
  const affiliation = [data.member?.department, data.member?.position].filter(Boolean).join(' · ');
  // 판단력 문항이 있는 회차만 '함정 발견' 절이 끼어든다 — 절 번호는 순서대로 다시 매긴다
  const hasTraps = data.traps.length > 0;
  const mcRows = data.rows.flatMap(r => (r.mc ? [r.mc] : []));
  const no = (n: number) => String(hasTraps && n >= 3 ? n + 1 : n).padStart(2, '0');

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="mx-auto max-w-[860px] px-4 py-6 print:max-w-none print:p-0">
        <div className="mb-4 flex items-center justify-between print:hidden">
          <Button variant="ghost" size="sm" asChild className="gap-1">
            <Link to="/admin/grading"><ArrowLeft className="h-4 w-4" /> 채점 목록</Link>
          </Button>
          <Button size="sm" onClick={() => window.print()} className="gap-1">
            <Printer className="h-4 w-4" /> 인쇄 · PDF 저장
          </Button>
        </div>

        <article className="overflow-hidden rounded-2xl bg-white text-[13px] leading-relaxed text-slate-800 shadow-sm ring-1 ring-slate-200 print:rounded-none print:shadow-none print:ring-0">
          {/* 머리 — 남색 띠(단색, 인쇄에서도 같은 색) */}
          <header className="relative bg-[#1e1b4b] px-8 pb-7 pt-6 text-white" style={EXACT}>
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">
                <p className="text-[11px] font-medium tracking-wide text-indigo-200">{data.orgName ? `${data.orgName} · ` : ''}AI 활용 역량평가</p>
                <h1 className="mt-1.5 text-[24px] font-bold leading-tight tracking-tight">역량 진단 결과 리포트</h1>
                <p className="mt-1 truncate text-[13px] text-indigo-100">{exam.title}</p>
                <dl className="mt-5 grid grid-cols-[52px_1fr] gap-x-3 gap-y-1 text-[12.5px]">
                  <dt className="text-indigo-300">응시자</dt><dd className="font-semibold">{data.name}</dd>
                  {affiliation && (<><dt className="text-indigo-300">소속</dt><dd>{affiliation}{data.member?.employee_no ? ` · ${data.member.employee_no}` : ''}</dd></>)}
                  <dt className="text-indigo-300">이메일</dt><dd className="text-indigo-100">{data.email || '-'}</dd>
                  <dt className="text-indigo-300">제출</dt><dd className="text-indigo-100">{fmtDate(session.submit_time)}</dd>
                </dl>
              </div>
              <ScoreRing score={my} passScore={passScore} />
            </div>
          </header>

          <div className="space-y-8 px-8 py-7 print:px-6">
            {/* 01 종합 */}
            <section data-testid="report-summary">
              <SectionTitle no={no(1)} title="종합 결과" />
              <div className="flex flex-wrap items-center gap-3">
                {my != null ? <PassChip pass={passed} size="md" /> : <span className="text-[12.5px] text-amber-700">채점 전입니다</span>}
                {data.gradeLevel && (
                  <span className="rounded-full px-2.5 py-1 text-[12px] font-semibold ring-1 ring-slate-200" style={{ color: data.gradeLevel.color ?? undefined, ...EXACT }}>
                    등급 {data.gradeLevel.name}
                  </span>
                )}
                {ungraded > 0 && <span className="text-[12px] text-amber-700">미채점 문항 {ungraded}개 — 점수가 바뀔 수 있습니다.</span>}
              </div>
              <div className="mt-4 grid grid-cols-2 overflow-hidden rounded-xl border sm:grid-cols-4">
                <Stat label="총점" value={my != null ? `${fmtNum(my)}` : '–'} unit="/ 100" />
                <Stat label="기준 점수" value={`${passScore}`} unit="점" />
                <Stat label="회차 내 위치" value={cohort.rank != null && cohort.n > 1 ? `상위 ${cohort.topPercent}%` : '–'} unit={cohort.rank != null ? (cohort.n > 1 ? `${cohort.n}명 중 ${cohort.rank}위` : '응시자 1명') : ''} />
                <Stat label="회차 평균" value={cohort.avg != null ? `${cohort.avg}` : '–'} unit={cohort.avg != null ? '점' : ''} />
              </div>
              {data.cohort.length >= 3 && my != null && <CohortStrip scores={data.cohort} my={my} passScore={passScore} />}
              <p className="mt-2 text-[11.5px] text-slate-500">획득 {fmtNum(earned)}점 / 배점 {fmtNum(possible)}점을 100점 만점으로 환산했습니다.</p>
            </section>

            {/* 02 역량 */}
            <section>
              <SectionTitle no={no(2)} title="역량 프로필" />
              {comp.length === 0 ? (
                <p className="rounded-lg bg-slate-50 px-4 py-6 text-center text-slate-500">이 회차 문항에 역량이 지정되지 않아 역량별 결과를 계산할 수 없습니다. (문제은행에서 문항별 역량을 지정하세요)</p>
              ) : (
                <div className={comp.length >= 3 ? 'grid items-center gap-6 sm:grid-cols-[300px_1fr]' : ''}>
                  {comp.length >= 3 && (
                    <div className="h-[250px]" aria-hidden>
                      <ResponsiveContainer width="100%" height="100%">
                        <RadarChart data={comp.map(c => ({ name: c.name, v: c.percent }))} outerRadius="62%">
                          <PolarGrid stroke="#e2e8f0" />
                          <PolarAngleAxis dataKey="name" tick={RadarLabel} />
                          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                          <Radar dataKey="v" stroke={SCORE_COLOR} strokeWidth={2} fill={SCORE_COLOR} fillOpacity={0.15} isAnimationActive={false} />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                  <div className="space-y-3" data-testid="report-competencies">
                    {comp.map(c => <ScoreBar key={c.id} label={c.name} percent={c.percent} hint={`${c.questionCount}문항 · ${fmtNum(c.earned)} / ${fmtNum(c.possible)}점`} />)}
                  </div>
                </div>
              )}
              {sg.strengths.length > 0 && (
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <Callout tone="good" title="강점" items={sg.strengths.map(s => `${s.name} ${s.percent}%`)} />
                  <Callout tone="gap" title="보완이 필요한 역량" items={sg.gaps.map(s => `${s.name} ${s.percent}%`)} />
                </div>
              )}
              {/* 과정 관찰 판정 — AI 심화 분석(행동 기준표). 없으면 만들기 버튼 */}
              {data.insights ? (
                <>
                  <div className="mt-5"><InsightsMeta createdAt={data.insights.created_at} busy={insBusy} onRefresh={() => void generateInsights(true)} /></div>
                  <CompetencyJudgments judgments={data.insights.payload.competency_judgments} />
                  <EvidenceNotes strengths={data.insights.payload.strengths} risks={data.insights.payload.risks} />
                  {insError && <p className="mt-2 text-[12px] text-destructive print:hidden">{insError}</p>}
                </>
              ) : (
                <div className="mt-5"><InsightsGenerateCard busy={insBusy} error={insError} onGenerate={() => void generateInsights(false)} /></div>
              )}
            </section>

            {/* 판단력 — 심어 둔 함정을 찾았는가(정답 대조). 판단력 문항이 있는 회차만 */}
            {hasTraps && (
              <section>
                <SectionTitle no="03" title="생성형 AI 판단력 — 함정 발견" />
                <TrapFindings reports={data.traps} />
              </section>
            )}

            {/* AI 활용 역량 면접 가이드 — 범용 질문 은행에서, 과정 판정에 따라 순서를 정한다 */}
            <section>
              <SectionTitle no={no(3)} title="AI 활용 역량 면접 가이드" />
              <InterviewGuide judgments={data.insights?.payload.competency_judgments ?? []} />
            </section>

            {/* 응시 과정 — 감독·AI 활용 숫자 + 사고 과정 프로필 */}
            <section>
              <SectionTitle no={no(4)} title="응시 과정" />
              <div className="grid gap-3 sm:grid-cols-3">
                <ProcessTile icon={MessageSquare} label="AI와 나눈 대화" value={data.agent ? `${data.agent.turns}회` : '–'} sub={data.agent ? `토큰 ${data.agent.tokens.toLocaleString()}` : '작업형 문항 없음'} />
                <ProcessTile icon={FileCheck2} label="제출한 결과물" value={data.agent ? `${data.agent.artifacts}개` : '–'} sub="AI 작업 공간에서 만든 파일" />
                <ProcessTile icon={ShieldCheck} label="감독 기록" value={eventTotal === 0 ? '이상 없음' : `${eventTotal}건`} sub={session.is_flagged ? '감독관 검토 표시' : '웹캠·화면 감독'} warn={eventTotal > 0 || !!session.is_flagged} />
              </div>
              {eventTotal > 0 && (
                <ul className="mt-3 grid gap-x-6 gap-y-1 rounded-lg bg-slate-50 px-4 py-3 text-[12px] sm:grid-cols-2">
                  {Object.entries(data.events).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                    <li key={k} className="flex justify-between"><span>{ALERT_EVENT_LABEL_MAP[k] ?? k}</span><span className="tabular-nums">{v}회</span></li>
                  ))}
                </ul>
              )}
              {session.submit_reason && session.submit_reason !== 'manual' && <p className="mt-2 text-[11.5px] text-slate-500">제출 사유: {session.submit_reason}</p>}
              {data.insights && <ProcessProfile insights={data.insights.payload} />}
            </section>

            {/* 문항별 */}
            <section className="break-inside-auto">
              <SectionTitle no={no(5)} title="문항별 결과" />
              {mcRows.length > 0 && (
                <p className="-mt-1.5 mb-2 text-[11.5px] text-slate-500">객관식 {mcRows.length}문항 중 {mcRows.filter(m => m.isCorrect).length}개 정답</p>
              )}
              <table className="w-full border-collapse text-[12.5px]" data-testid="report-questions">
                <thead>
                  <tr className="border-b-2 border-slate-200 text-left text-[11.5px] text-slate-500">
                    <th className="w-8 py-2 font-medium">#</th>
                    <th className="py-2 font-medium">문항</th>
                    <th className="w-16 py-2 font-medium">유형</th>
                    <th className="w-36 py-2 text-right font-medium">점수</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map(r => (
                    <tr key={r.id} className="break-inside-avoid border-b border-slate-100 align-top">
                      <td className="py-2.5 tabular-nums text-slate-500">{r.order}</td>
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-slate-800">{r.title}</p>
                        {r.mc && <p className={`mt-1 text-[11.5px] font-medium ${r.mc.isCorrect ? 'text-emerald-700' : 'text-red-700'}`} style={EXACT}>{mcLineText(r.mc)}</p>}
                        {r.feedback && <p className="mt-1 text-[11.5px] leading-snug text-slate-500 line-clamp-3 print:line-clamp-none">{r.feedback}</p>}
                        {!r.answered && !r.mc && <p className="mt-0.5 text-[11px] text-red-700">미응답</p>}
                      </td>
                      <td className="py-2.5 text-slate-600">{TYPE_LABEL[r.type] ?? r.type}</td>
                      <td className="py-2.5 text-right">
                        {r.score == null ? <span className="text-amber-700">미채점</span> : (
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100" style={EXACT}>
                              <div className="h-full rounded-full" style={{ width: `${r.points ? Math.min(100, (r.score / r.points) * 100) : 0}%`, background: SCORE_COLOR, ...EXACT }} />
                            </div>
                            <span className="w-14 text-right tabular-nums"><b>{fmtNum(r.score)}</b><span className="text-slate-400"> / {fmtNum(r.points)}</span></span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <footer className="border-t bg-slate-50 px-8 py-4 text-[10.5px] leading-snug text-slate-500 print:px-6" style={EXACT}>
            <div className="mb-1 flex justify-between text-[10.5px] text-slate-400">
              <span>발행 {fmtDate(new Date().toISOString())}</span><span>세션 {session.id.slice(0, 8)}</span>
            </div>
            이 리포트는 평가 결과를 요약한 참고 자료입니다. 서술형·실무형 문항 점수에는 AI 자동 채점이 포함될 수 있으며,
            채용·배치 등 최종 결정은 담당자가 원 답안과 감독 기록을 함께 검토해 내려야 합니다.
            개인정보가 포함되어 있으므로 평가 목적 외 사용·외부 공유를 금합니다.
          </footer>
        </article>
      </div>
    </div>
  );
}

const EXACT = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;

function SectionTitle({ no, title }: { no: string; title: string }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-[15px] font-bold text-slate-900">
      <span className="text-[12px] font-semibold tabular-nums text-indigo-600">{no}</span>{title}
    </h2>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="border-b border-r px-4 py-3 last:border-r-0 sm:border-b-0 [&:nth-child(2)]:border-r-0 sm:[&:nth-child(2)]:border-r">
      <div className="text-[11.5px] text-slate-500">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-[20px] font-bold tabular-nums tracking-tight text-slate-900">{value}</span>
        <span className="text-[11px] text-slate-500">{unit}</span>
      </div>
    </div>
  );
}

/** 총점 원 — 기준 점수 위치에 눈금을 함께 그린다 */
function ScoreRing({ score, passScore }: { score: number | null; passScore: number }) {
  const r = 58, c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, score ?? 0));
  const tick = (passScore / 100) * 2 * Math.PI - Math.PI / 2;
  return (
    <div className="flex shrink-0 flex-col items-center gap-2"><div className="relative h-[148px] w-[148px]" role="img" aria-label={score != null ? `총점 ${fmtNum(score)}점, 기준 ${passScore}점` : '채점 전'}>
      <svg viewBox="0 0 148 148" className="h-full w-full -rotate-90" style={EXACT}>
        <circle cx="74" cy="74" r={r} fill="none" stroke="#3730a3" strokeWidth="11" />
        {score != null && <circle cx="74" cy="74" r={r} fill="none" stroke="#a5b4fc" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} />}
      </svg>
      <svg viewBox="0 0 148 148" className="absolute inset-0 h-full w-full" aria-hidden>
        <line x1={74 + Math.cos(tick) * 49} y1={74 + Math.sin(tick) * 49} x2={74 + Math.cos(tick) * 68} y2={74 + Math.sin(tick) * 68} stroke="#fde68a" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[40px] font-bold leading-none tabular-nums">{score != null ? fmtNum(score) : '–'}</span>
        <span className="mt-1 text-[11px] text-indigo-200">/ 100점</span>
      </div>
    </div>
      <span className="flex items-center gap-1.5 text-[11px] text-indigo-200"><span className="inline-block h-[2px] w-3 rounded bg-amber-200" style={EXACT} />기준 {passScore}점</span>
    </div>
  );
}

/** 같은 회차 점수 분포 띠 — 10점 칸 막대 + 내 위치 표시 */
function CohortStrip({ scores, my, passScore }: { scores: number[]; my: number; passScore: number }) {
  const bins = Array.from({ length: 10 }, () => 0);
  for (const s of scores) bins[Math.min(9, Math.max(0, Math.floor(s / 10)))]++;
  const max = Math.max(...bins, 1);
  const myX = Math.max(0, Math.min(100, my));
  return (
    <div className="mt-4 rounded-xl border px-4 pb-3 pt-4" data-testid="report-cohort">
      <div className="mb-2 flex items-baseline justify-between text-[11.5px] text-slate-500">
        <span>같은 회차 점수 분포 ({scores.length}명)</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ background: SCORE_COLOR, ...EXACT }} />내 점수 {fmtNum(my)}점 · 점선 기준 {passScore}점</span>
      </div>
      <div className="relative h-16">
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {bins.map((n, i) => (
            <div key={i} className="flex-1 rounded-t" title={`${i * 10}–${i === 9 ? 100 : i * 10 + 9}점 ${n}명`}
              style={{ height: `${(n / max) * 100}%`, minHeight: n ? 3 : 0, background: myX >= i * 10 && (myX < i * 10 + 10 || i === 9) ? SCORE_COLOR : SCORE_COLOR_SOFT, ...EXACT }} />
          ))}
        </div>
        <div className="absolute inset-y-0 border-l-2 border-dashed border-amber-500" style={{ left: `${passScore}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-slate-400"><span>0</span><span>50</span><span>100</span></div>
    </div>
  );
}

function Callout({ tone, title, items }: { tone: 'good' | 'gap'; title: string; items: string[] }) {
  const good = tone === 'good';
  const Icon = good ? TrendingUp : TrendingDown;
  return (
    <div className={`rounded-xl border px-4 py-3 ${good ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/60'}`} style={EXACT}>
      <p className={`flex items-center gap-1.5 text-[12px] font-semibold ${good ? 'text-emerald-800' : 'text-amber-800'}`}><Icon className="h-3.5 w-3.5" />{title}</p>
      <ul className="mt-1.5 space-y-0.5 text-[12.5px] text-slate-700">{items.map(t => <li key={t}>· {t}</li>)}</ul>
    </div>
  );
}

function ProcessTile({ icon: Icon, label, value, sub, warn }: { icon: typeof ShieldCheck; label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="rounded-xl border px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11.5px] text-slate-500"><Icon className="h-3.5 w-3.5" />{label}</div>
      <div className={`mt-1 text-[18px] font-bold tabular-nums ${warn ? 'text-amber-700' : 'text-slate-900'}`}>{value}</div>
      <div className="text-[11px] text-slate-500">{sub}</div>
    </div>
  );
}

function fmtNum(n: number) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

async function load(sessionId: string): Promise<ReportData> {
  const { data: session, error } = await supabase.from('exam_sessions').select('*, exams(*)').eq('id', sessionId).single();
  if (error || !session) throw new Error(error?.message ?? '세션을 찾을 수 없습니다');
  const exam = (session as any).exams;

  const [eqsR, ansR, profR, memR, emailR, cohortR, evR, agR, artR, orgR, glR, insR] = await Promise.all([
    supabase.from('exam_questions').select('question_id, order_num, points_override').eq('exam_id', exam.id).order('order_num'),
    supabase.from('answers').select('question_id, score, feedback, content, file_url, file_paths, slot_values').eq('session_id', sessionId),
    supabase.from('profiles').select('name').eq('id', session.applicant_id).maybeSingle(),
    supabase.from('org_members').select('department, position, employee_no, display_name').eq('org_id', session.org_id).eq('user_id', session.applicant_id).maybeSingle(),
    (supabase as any).rpc('get_user_emails'),
    supabase.from('exam_sessions').select('score_total').eq('exam_id', exam.id).not('score_total', 'is', null),
    supabase.from('monitoring_events').select('event_type').eq('session_id', sessionId),
    supabase.from('exam_agent_sessions').select('turn_count, prompt_tokens, completion_tokens').eq('session_id', sessionId),
    supabase.from('exam_agent_artifacts').select('id, exam_agent_sessions!inner(session_id, question_id)').eq('exam_agent_sessions.session_id', sessionId).eq('submitted', true),
    supabase.from('organizations').select('name').eq('id', session.org_id).maybeSingle(),
    session.grade_level_id ? supabase.from('grade_levels').select('name, color').eq('id', session.grade_level_id).maybeSingle() : Promise.resolve({ data: null }),
    // 0051 report_insights — 타입 생성 전이라 any 로 읽는다
    (supabase as any).from('report_insights').select('payload, created_at').eq('session_id', sessionId).maybeSingle(),
  ]);
  // 0052 판단력 문항 함정 대조 결과(평가자만 읽음). 표가 없거나 권한이 없으면 빈 목록
  type TrapRowDb = { question_id: string; payload: TrapPayload };
  type UntypedTable = { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => PromiseLike<{ data: TrapRowDb[] | null }> } } };
  const trapR = await (supabase as unknown as UntypedTable).from('answer_trap_checks').select('question_id, payload').eq('session_id', sessionId);
  const trapByQ = new Map<string, TrapPayload>((trapR?.data ?? []).map(t => [t.question_id, t.payload]));

  const eqs = eqsR.data ?? [];
  const qIds = eqs.map(e => e.question_id);
  const [qR, linkR] = await Promise.all([
    qIds.length ? supabase.from('questions').select('id, content, type, points, answer_key').in('id', qIds) : Promise.resolve({ data: [] as any[] }),
    qIds.length ? supabase.from('question_competencies').select('question_id, competency_id, weight').in('question_id', qIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const links = (linkR.data ?? []).map((l: any) => ({ ...l, weight: Number(l.weight ?? 1) }));
  const compIds = [...new Set(links.map((l: any) => l.competency_id))];
  // 상위 역량까지 올라가야 하므로 같은 프레임워크의 역량을 모두 읽는다
  let comps: CompetencyInfo[] = [];
  if (compIds.length) {
    const { data: direct } = await supabase.from('competencies').select('framework_id').in('id', compIds);
    const fwIds = [...new Set((direct ?? []).map(d => d.framework_id))];
    const { data: all } = await supabase.from('competencies').select('id, name, code, parent_id, sort_order').in('framework_id', fwIds);
    comps = (all ?? []) as CompetencyInfo[];
  }

  const qById = new Map((qR.data ?? []).map((q: any) => [q.id, q]));
  const ansByQ = new Map((ansR.data ?? []).map((a: any) => [a.question_id, a]));
  // 작업형은 답안 칸이 비어 있어도 작업 공간에서 파일을 제출했으면 응답한 것이다
  const filed = new Set((artR.data ?? []).map((x: any) => x.exam_agent_sessions?.question_id).filter(Boolean));
  const rows: Row[] = eqs.map((e, i) => {
    const q: any = qById.get(e.question_id) ?? {};
    const a: any = ansByQ.get(e.question_id);
    const answered = filed.has(e.question_id) || !!a && !!(a.content || a.file_url || (Array.isArray(a.file_paths) && a.file_paths.length) || (a.slot_values && Object.keys(a.slot_values).length));
    return {
      id: e.question_id, order: e.order_num ?? i + 1,
      title: questionTitle(q.content, `문항 ${i + 1}`), type: q.type ?? '-',
      points: Number(e.points_override ?? q.points ?? 0),
      score: rowScore(a?.score, answered, session.score_total != null),
      feedback: a?.feedback ?? null, answered,
      mc: q.type === 'multiple_choice' ? mcReportLine(q.answer_key, a?.content, a?.score != null ? Number(a.score) : null) : undefined,
    };
  });

  const traps = rows
    .map(r => buildTrapQuestion({ id: r.id, order: r.order, title: r.title, answer_key: qById.get(r.id)?.answer_key }, trapByQ.get(r.id)))
    .filter((t): t is TrapQuestionReport => t != null);

  const events: Record<string, number> = {};
  for (const ev of evR.data ?? []) events[ev.event_type] = (events[ev.event_type] ?? 0) + 1;

  const ag = agR.data ?? [];
  const agent = ag.length ? {
    turns: ag.reduce((s, x: any) => s + (x.turn_count ?? 0), 0),
    tokens: ag.reduce((s, x: any) => s + (x.prompt_tokens ?? 0) + (x.completion_tokens ?? 0), 0),
    artifacts: (artR.data ?? []).length,
  } : null;

  const emailRow = (emailR.data ?? []).find((e: any) => (e.id ?? e.user_id) === session.applicant_id);
  return {
    session, exam,
    name: memR.data?.display_name || profR.data?.name || '(이름 없음)',
    email: emailRow?.email ?? '',
    member: memR.data, gradeLevel: (glR as any).data,
    rows, comps, links,
    cohort: (cohortR.data ?? []).map(s => Number(s.score_total)),
    events, agent, orgName: orgR.data?.name ?? '',
    // 옛 형식(v1) 저장본은 화면 구조가 달라 없는 것으로 보고 다시 만들게 한다
    insights: insR?.data && (insR.data.payload as ReportInsights)?.version === 2 ? { payload: insR.data.payload as ReportInsights, created_at: insR.data.created_at } : null,
    traps,
  };
}
