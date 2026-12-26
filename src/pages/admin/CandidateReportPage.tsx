import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { AlertTriangle, ArrowRight, ChevronLeft, Printer, MessageSquare, FileCheck2, ShieldCheck, TrendingUp, TrendingDown } from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { cn } from '@/lib/utils';
import { SCORE_COLOR, SCORE_COLOR_MID, SCORE_COLOR_SOFT } from '@/components/report/ReportParts';
import { ALERT_EVENT_LABEL_MAP } from '@/lib/alertEventTypes';
import { InsightsGenerateCard, InsightsMeta, InterviewGuide, EvidenceNotes, ProcessProfile, CompetencyJudgments, CompetencyEvidence } from '@/components/report/ReportInsightsPanel';
import { TrapFindings } from '@/components/report/TrapFindings';
import { buildTrapQuestion, type TrapPayload, type TrapQuestionReport } from '@/lib/trapReport';
import type { ReportInsights } from '../../../supabase/functions/_shared/reportInsights';
import {
  competencyScores, cohortStats, strengthsAndGaps, questionTitle, mcReportLine, mcLineText, rowScore, type McReportLine,
  type CompetencyInfo, type QuestionCompetency, type ReportQuestion,
} from '@/lib/candidateReport';

const TYPE_LABEL: Record<string, string> = {
  multiple_choice: '객관식', short_answer: '단답형', essay: '서술형',
  work_based: '작업형', file_upload: '파일 제출', practical: '실습형',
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
  const [pickedId, setPickedId] = useState<string | null>(null);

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
  // 판단력 문항이 있는 회차만 '함정 발견' 절이 나온다
  const hasTraps = data.traps.length > 0;
  const mcRows = data.rows.flatMap(r => (r.mc ? [r.mc] : []));

  const judgments = data.insights?.payload.competency_judgments ?? [];
  const picked = comp.find(c => c.id === pickedId) ?? comp.find(c => c.code === 'CAP.E') ?? comp[0];
  const pickedAt = comp.findIndex(c => c.id === picked?.id);

  return (
    // 인쇄물과 같은 모습을 보이도록 리포트는 늘 밝은 바탕이다
    <div className="light-surface min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-[1150px] px-8 pb-10 pt-5 print:max-w-none print:p-0">
        <div className="mb-7 flex items-center justify-between border-b pb-4 print:hidden">
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/grading"><ChevronLeft strokeWidth={1.7} /> 채점 목록</Link>
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer strokeWidth={1.7} /> 인쇄 · PDF 저장
          </Button>
        </div>

        <article className="text-[14px] leading-relaxed">
          <header className="flex items-end justify-between gap-6">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><BrandMark size={16} className="text-foreground" />{data.orgName ? `${data.orgName} · ` : ''}AI 활용 역량평가</p>
              <h1 className="mt-2 text-[28px] font-bold leading-tight">역량 진단 결과 리포트</h1>
              <p className="mt-2 text-[15px] text-muted-foreground">
                {exam.title}<span className="mx-3">/</span><b className="font-semibold text-foreground">{data.name}</b>{affiliation ? ` · ${affiliation}` : ''}{data.member?.employee_no ? ` · ${data.member.employee_no}` : ''}
              </p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{data.email || '-'} · 제출 {fmtDate(session.submit_time)}</p>
            </div>
            <div className="shrink-0 whitespace-nowrap" role="img" aria-label={my != null ? `총점 ${fmtNum(my)}점, 기준 ${passScore}점` : '채점 전'}>
              <span className="text-[43px] font-bold leading-none tracking-[-0.045em]">{my != null ? fmtNum(my) : '–'}</span>
              <span className="ml-1.5 text-[16px] text-muted-foreground">/ 100점</span>
            </div>
          </header>

          <div className="mt-7 space-y-10">
            {/* 종합 */}
            <section data-testid="report-summary">
              <div className="grid grid-cols-2 gap-y-4 rounded-[10px] border py-[18px] sm:grid-cols-4">
                <Stat label="종합 결과" value={my == null ? '채점 전' : passed ? '기준 충족' : '기준 미달'} unit={data.gradeLevel ? `등급 ${data.gradeLevel.name}` : ''} warn={my == null} />
                <Stat label="기준 점수" value={`${passScore}`} unit="점" />
                <Stat label="회차 내 위치" value={cohort.rank != null && cohort.n > 1 ? `상위 ${cohort.topPercent}%` : '–'} unit={cohort.rank != null ? (cohort.n > 1 ? `${cohort.n}명 중 ${cohort.rank}위` : '응시자 1명') : ''} />
                <Stat label="회차 평균" value={cohort.avg != null ? `${cohort.avg}` : '–'} unit={cohort.avg != null ? '점' : ''} />
              </div>
              {ungraded > 0 && <p className="mt-3 flex items-center gap-1.5 text-[13.5px] font-medium text-warning"><AlertTriangle className="h-4 w-4" />미채점 문항 {ungraded}개 — 점수가 바뀔 수 있습니다.</p>}
            </section>

            {/* 역량 — 왼쪽에서 고르면 오른쪽에 과정 근거 */}
            <section>
              {comp.length === 0 ? (
                <>
                  <SectionTitle title="역량 프로필" />
                  <p className="rounded-lg bg-muted px-4 py-6 text-center text-muted-foreground">이 회차 문항에 역량이 지정되지 않아 역량별 결과를 계산할 수 없습니다. (문제은행에서 문항별 역량을 지정하세요)</p>
                </>
              ) : (
                <div className="grid gap-11 md:grid-cols-[1.087fr_1fr] print:grid-cols-1">
                  <div>
                    <SectionTitle title="역량 프로필" note="역량을 선택하면 근거가 표시됩니다" />
                    <div data-testid="report-competencies" role="group" aria-label="역량 선택">
                      {comp.map(c => {
                        const on = c.id === picked?.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setPickedId(c.id)}
                            title={`${c.questionCount}문항 · ${fmtNum(c.earned)} / ${fmtNum(c.possible)}점`}
                            className={cn(
                              'grid w-full grid-cols-[minmax(0,1fr)_minmax(120px,280px)_64px] items-center gap-3 border-b px-2.5 py-3 text-left text-[15px] transition-colors',
                              on ? 'bg-muted font-semibold text-sidebar-accent-foreground print:bg-transparent print:font-normal print:text-foreground' : 'hover:bg-muted',
                            )}
                          >
                            <span className="truncate">{c.name.replace(/ 역량$/, '')}</span>
                            <span className="h-2 overflow-hidden rounded-full bg-secondary" style={EXACT}>
                              <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, c.percent))}%`, background: on ? SCORE_COLOR : SCORE_COLOR_MID, ...EXACT }} />
                            </span>
                            <span className="text-right font-semibold">{c.percent}%</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-4 text-[13px] text-muted-foreground">획득 {fmtNum(earned)}점 / 배점 {fmtNum(possible)}점을 100점 만점으로 환산했습니다. 역량별 값은 그 역량 문항의 득점률입니다.</p>
                  </div>
                  <div className="rounded-xl bg-muted px-7 py-7 print:hidden">
                    {data.insights
                      ? picked && <CompetencyEvidence index={pickedAt + 1} name={picked.name} judgment={judgments.find(j => j.code === picked.code)} />
                      : <InsightsGenerateCard busy={insBusy} error={insError} onGenerate={() => void generateInsights(false)} />}
                  </div>
                </div>
              )}

              <div className="mt-6 flex items-center justify-between print:hidden">
                <Button variant="outline" size="sm" asChild><Link to="/admin/grading"><ChevronLeft strokeWidth={1.7} /> 채점 목록</Link></Button>
                <Button size="sm" onClick={() => document.getElementById('interview-guide')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                  면접 가이드 보기 <ArrowRight strokeWidth={1.7} />
                </Button>
              </div>

              {(sg.strengths.length > 0 || data.cohort.length >= 3) && (
                <div className="mt-8 grid gap-5 md:grid-cols-2">
                  {sg.strengths.length > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Callout icon={TrendingUp} title="강점" items={sg.strengths.map(s => `${s.name} ${s.percent}%`)} />
                      <Callout icon={TrendingDown} title="보완이 필요한 역량" items={sg.gaps.map(s => `${s.name} ${s.percent}%`)} />
                    </div>
                  )}
                  {data.cohort.length >= 3 && my != null && <CohortStrip scores={data.cohort} my={my} passScore={passScore} />}
                </div>
              )}

              {/* 과정 관찰 판정 — AI 심화 분석(행동 기준표). 없으면 위 오른쪽 칸에 만들기 단추 */}
              {data.insights ? (
                <>
                  <CompetencyJudgments judgments={judgments} />
                  <EvidenceNotes strengths={data.insights.payload.strengths} risks={data.insights.payload.risks} />
                  <div className="mt-4"><InsightsMeta createdAt={data.insights.created_at} busy={insBusy} onRefresh={() => void generateInsights(true)} /></div>
                  {insError && <p className="mt-2 text-[13px] text-destructive print:hidden">{insError}</p>}
                </>
              ) : comp.length === 0 && (
                <div className="mt-5"><InsightsGenerateCard busy={insBusy} error={insError} onGenerate={() => void generateInsights(false)} /></div>
              )}
            </section>

            {/* 판단력 — 심어 둔 함정을 찾았는가(정답 대조). 판단력 문항이 있는 회차만 */}
            {hasTraps && (
              <section>
                <SectionTitle title="생성형 AI 판단력 — 함정 발견" />
                <TrapFindings reports={data.traps} />
              </section>
            )}

            {/* AI 활용 역량 면접 가이드 — 범용 질문 은행에서, 과정 판정에 따라 순서를 정한다 */}
            <section id="interview-guide" className="scroll-mt-6">
              <SectionTitle title="AI 활용 역량 면접 가이드" />
              <InterviewGuide judgments={judgments} />
            </section>

            {/* 응시 과정 — 감독·AI 활용 숫자 + 사고 과정 프로필 */}
            <section>
              <SectionTitle title="응시 과정" />
              <div className="grid rounded-[10px] border py-4 sm:grid-cols-3">
                <ProcessTile icon={MessageSquare} label="AI와 나눈 대화" value={data.agent ? `${data.agent.turns}회` : '–'} sub={data.agent ? `토큰 ${data.agent.tokens.toLocaleString()}` : '작업형 문항 없음'} />
                <ProcessTile icon={FileCheck2} label="제출한 결과물" value={data.agent ? `${data.agent.artifacts}개` : '–'} sub="AI 작업 공간에서 만든 파일" />
                <ProcessTile icon={ShieldCheck} label="감독 기록" value={eventTotal === 0 ? '이상 없음' : `${eventTotal}건`} sub={session.is_flagged ? '감독관 검토 표시' : '웹캠·화면 감독'} warn={eventTotal > 0 || !!session.is_flagged} />
              </div>
              {eventTotal > 0 && (
                <ul className="mt-3 grid gap-x-6 gap-y-1 rounded-lg bg-muted px-4 py-3 text-[13.5px] sm:grid-cols-2">
                  {Object.entries(data.events).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                    <li key={k} className="flex justify-between"><span>{ALERT_EVENT_LABEL_MAP[k] ?? k}</span><span className="tabular-nums">{v}회</span></li>
                  ))}
                </ul>
              )}
              {session.submit_reason && session.submit_reason !== 'manual' && <p className="mt-2 text-[13px] text-muted-foreground">제출 사유: {session.submit_reason}</p>}
              {data.insights && <ProcessProfile insights={data.insights.payload} />}
            </section>

            {/* 문항별 */}
            <section className="break-inside-auto">
              <SectionTitle title="문항별 결과" />
              {mcRows.length > 0 && (
                <p className="-mt-1.5 mb-2 text-[13px] text-muted-foreground">객관식 {mcRows.length}문항 중 {mcRows.filter(m => m.isCorrect).length}개 정답</p>
              )}
              <table className="w-full border-collapse text-[14px]" data-testid="report-questions">
                <thead>
                  <tr className="border-b bg-muted text-left text-[13px] text-muted-foreground">
                    <th className="w-12 px-3 py-2.5 font-medium">#</th>
                    <th className="py-2.5 font-medium">문항</th>
                    <th className="w-20 py-2.5 font-medium">유형</th>
                    <th className="w-44 px-3 py-2.5 text-right font-medium">점수</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map(r => (
                    <tr key={r.id} className="break-inside-avoid border-b border-border align-top">
                      <td className="px-3 py-3 tabular-nums text-muted-foreground">{r.order}</td>
                      <td className="py-3 pr-3">
                        <p className="font-medium text-foreground">{r.title}</p>
                        {r.mc && <p className={`mt-1 text-[13px] font-medium ${r.mc.isCorrect ? 'text-success' : 'text-destructive'}`} style={EXACT}>{mcLineText(r.mc)}</p>}
                        {r.feedback && <p className="mt-1 text-[13px] leading-snug text-muted-foreground line-clamp-3 print:line-clamp-none">{r.feedback}</p>}
                        {!r.answered && !r.mc && <p className="mt-0.5 text-[12.5px] text-destructive">미응답</p>}
                      </td>
                      <td className="py-3 text-muted-foreground">{TYPE_LABEL[r.type] ?? r.type}</td>
                      <td className="px-3 py-3 text-right">
                        {r.score == null ? <span className="text-warning">미채점</span> : (
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-1.5 w-14 overflow-hidden rounded-full bg-secondary" style={EXACT}>
                              <div className="h-full rounded-full" style={{ width: `${r.points ? Math.min(100, (r.score / r.points) * 100) : 0}%`, background: SCORE_COLOR_MID, ...EXACT }} />
                            </div>
                            <span className="w-16 text-right tabular-nums"><b>{fmtNum(r.score)}</b><span className="text-muted-foreground"> / {fmtNum(r.points)}</span></span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <footer className="mt-10 border-t pt-4 text-[12.5px] leading-relaxed text-muted-foreground">
            <div className="mb-1 flex justify-between text-[12px] text-muted-foreground">
              <span>발행 {fmtDate(new Date().toISOString())}</span><span>세션 {session.id.slice(0, 8)}</span>
            </div>
            이 리포트는 평가 결과를 요약한 참고 자료입니다. 서술형·작업형 문항 점수에는 AI 자동 채점이 포함될 수 있으며,
            채용·배치 등 최종 결정은 담당자가 원 답안과 감독 기록을 함께 검토해 내려야 합니다.
            개인정보가 포함되어 있으므로 평가 목적 외 사용·외부 공유를 금합니다.
          </footer>
        </article>
      </div>
    </div>
  );
}

const EXACT = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;

function SectionTitle({ title, note }: { title: string; note?: string }) {
  return (
    <div className="mb-3.5 flex break-after-avoid items-baseline justify-between gap-3">
      <h2 className="text-[18px] font-semibold">{title}</h2>
      {note && <span className="text-[13px] text-muted-foreground print:hidden">{note}</span>}
    </div>
  );
}

function Stat({ label, value, unit, warn }: { label: string; value: string; unit: string; warn?: boolean }) {
  return (
    <div className="border-r px-6 last:border-r-0 [&:nth-child(2)]:border-r-0 sm:[&:nth-child(2)]:border-r">
      <div className="text-[14px] text-muted-foreground">{label}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
        <span className={cn('text-[25px] font-semibold leading-snug tracking-[-0.04em]', warn && 'text-warning')}>{value}</span>
        <span className="text-[13.5px] text-muted-foreground">{unit}</span>
      </div>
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
    <div className="break-inside-avoid rounded-[9px] border px-5 pb-3 pt-4" data-testid="report-cohort">
      <div className="mb-2 flex items-baseline justify-between text-[13px] text-muted-foreground">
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
        <div className="absolute inset-y-0 border-l-2 border-dashed border-foreground/60" style={{ left: `${passScore}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[11.5px] tabular-nums text-muted-foreground"><span>0</span><span>50</span><span>100</span></div>
    </div>
  );
}

function Callout({ icon: Icon, title, items }: { icon: typeof TrendingUp; title: string; items: string[] }) {
  return (
    <div className="break-inside-avoid rounded-[9px] border px-5 py-4">
      <p className="flex items-center gap-2 text-[14px] font-semibold"><Icon className="h-[17px] w-[17px]" strokeWidth={1.7} />{title}</p>
      <ul className="mt-2 space-y-1 text-[14px] text-foreground/85">{items.map(t => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

function ProcessTile({ icon: Icon, label, value, sub, warn }: { icon: typeof ShieldCheck; label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="border-r px-6 last:border-r-0">
      <div className="flex items-center gap-2 text-[14px] text-muted-foreground"><Icon className="h-4 w-4" strokeWidth={1.7} />{label}</div>
      <div className={`mt-1 text-[22px] font-semibold ${warn ? 'text-warning' : 'text-foreground'}`}>{value}</div>
      <div className="text-[12.5px] text-muted-foreground">{sub}</div>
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
