// 조직 통계 — 회차(시험) 단위의 응시·채점 현황, 점수 분포, 역량·문항별 득점률.
// 계산은 src/lib/statsSummary.ts(순수 모듈)가 맡고, 이 화면은 읽어 오기와 그리기만 한다.
// 테스트 회차(is_test_mode)는 기본으로 빼고, 스위치를 켜야 함께 센다.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { ChevronRight, FileText, Users, Send, ClipboardCheck, Gauge, Target } from 'lucide-react';
import {
  summarize, histogram, perExam, questionAverages, competencyAverages, isGraded,
  type StatExam, type StatSession, type StatAnswer, type StatExamQuestion,
} from '@/lib/statsSummary';
import { ScoreBar, PassChip, SCORE_COLOR as PRIMARY, SCORE_COLOR_SOFT as PRIMARY_SOFT } from '@/components/report/ReportParts';
import { questionTitle, type CompetencyInfo, type QuestionCompetency } from '@/lib/candidateReport';

interface ExamOpt extends StatExam { exam_date: string | null }
interface Loaded {
  sessions: (StatSession & { applicant_id: string; submit_time: string | null })[];
  answers: StatAnswer[];
  eqs: StatExamQuestion[];
  links: QuestionCompetency[];
  comps: CompetencyInfo[];
  names: Record<string, string>;
}

/** PostgREST 기본 1,000행 제한을 넘는 표를 끝까지 읽는다 */
async function fetchAll<T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

const chunks = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function load(examIds: string[]): Promise<Loaded> {
  if (examIds.length === 0) return { sessions: [], answers: [], eqs: [], links: [], comps: [], names: {} };
  const sessions = (await fetchAll((f, t) =>
    supabase.from('exam_sessions').select('id, exam_id, applicant_id, status, score_total, submit_time').in('exam_id', examIds).range(f, t),
  )) as Loaded['sessions'];

  const graded = sessions.filter(isGraded).map(s => s.id);
  const answers: StatAnswer[] = [];
  for (const ids of chunks(graded)) {
    answers.push(...((await fetchAll((f, t) =>
      supabase.from('answers').select('session_id, question_id, score').in('session_id', ids).range(f, t),
    )) as StatAnswer[]));
  }

  const eqRows = (await fetchAll((f, t) =>
    supabase.from('exam_questions').select('exam_id, question_id, order_num, points_override').in('exam_id', examIds).range(f, t),
  )) as { exam_id: string; question_id: string; order_num: number | null; points_override: number | null }[];
  const qIds = [...new Set(eqRows.map(e => e.question_id))];
  const [qR, linkR] = await Promise.all([
    qIds.length ? supabase.from('questions').select('id, content, points').in('id', qIds) : Promise.resolve({ data: [] as { id: string; content: string | null; points: number | null }[] }),
    qIds.length ? supabase.from('question_competencies').select('question_id, competency_id, weight').in('question_id', qIds) : Promise.resolve({ data: [] as { question_id: string; competency_id: string; weight: number | null }[] }),
  ]);
  const qById = new Map((qR.data ?? []).map(q => [q.id, q]));
  const eqs: StatExamQuestion[] = eqRows.map((e, i) => {
    const q = qById.get(e.question_id);
    return {
      exam_id: e.exam_id, question_id: e.question_id, order: e.order_num ?? i + 1,
      points: Number(e.points_override ?? q?.points ?? 0),
      title: questionTitle(q?.content, `문항 ${e.order_num ?? i + 1}`),
    };
  });
  const links = (linkR.data ?? []).map(l => ({ ...l, weight: Number(l.weight ?? 1) }));

  // 상위 역량까지 올라가야 하므로 같은 프레임워크의 역량을 모두 읽는다(응시자 리포트와 같은 방식)
  let comps: CompetencyInfo[] = [];
  const compIds = [...new Set(links.map(l => l.competency_id))];
  if (compIds.length) {
    const { data: direct } = await supabase.from('competencies').select('framework_id').in('id', compIds);
    const fwIds = [...new Set((direct ?? []).map(d => d.framework_id))];
    const { data: all } = await supabase.from('competencies').select('id, name, code, parent_id, sort_order').in('framework_id', fwIds);
    comps = (all ?? []) as CompetencyInfo[];
  }

  const applicantIds = [...new Set(sessions.map(s => s.applicant_id))];
  const names: Record<string, string> = {};
  for (const ids of chunks(applicantIds)) {
    const { data } = await supabase.from('profiles').select('id, name').in('id', ids);
    for (const p of data ?? []) names[p.id] = p.name ?? '';
  }
  return { sessions, answers, eqs, links, comps, names };
}

export default function StatsPage() {
  const { activeOrgId } = useAuth();
  const [exams, setExams] = useState<ExamOpt[] | null>(null);
  const [selected, setSelected] = useState<string>('all');
  const [includeTest, setIncludeTest] = useState(false);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelected('all');
    setExams(null);
    if (!activeOrgId) return;
    supabase.from('exams').select('id, title, pass_score, is_test_mode, exam_date').eq('org_id', activeOrgId).order('exam_date', { ascending: false })
      .then(({ data: rows }) => setExams((rows ?? []) as ExamOpt[]));
  }, [activeOrgId]);

  const scoped = useMemo(() => {
    if (!exams) return [];
    const pool = includeTest ? exams : exams.filter(e => !e.is_test_mode);
    return selected === 'all' ? pool : pool.filter(e => e.id === selected);
  }, [exams, includeTest, selected]);

  useEffect(() => {
    if (!exams) return;
    let alive = true;
    setData(null);
    setError(null);
    load(scoped.map(e => e.id))
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) setError(String(e?.message ?? e)); });
    return () => { alive = false; };
  }, [exams, scoped]);

  // 테스트 회차를 끄면 선택했던 테스트 회차는 목록에서 사라지므로 전체로 돌린다
  useEffect(() => {
    if (!includeTest && exams?.find(e => e.id === selected)?.is_test_mode) setSelected('all');
  }, [includeTest, exams, selected]);

  const view = useMemo(() => {
    if (!data) return null;
    const summary = summarize(data.sessions, scoped);
    const scores = data.sessions.filter(isGraded).map(s => Number(s.score_total));
    const hist = histogram(scores);
    const rows = perExam(data.sessions, scoped);
    const graded = new Set(data.sessions.filter(isGraded).map(s => s.id));
    // 회차가 하나뿐이면(선택했거나 범위에 하나만 있으면) 문항별 평균과 기준선을 보여 준다
    const single = scoped.length === 1;
    const qAvg = single ? questionAverages(data.eqs, data.answers, graded) : [];
    const cAvg = competencyAverages(data.sessions, data.eqs, data.answers, data.links, data.comps);
    const passLine = single ? Number(scoped[0]?.pass_score ?? 0) : null;
    const titleOf = new Map(scoped.map(e => [e.id, e.title]));
    const passOf = new Map(scoped.map(e => [e.id, Number(e.pass_score ?? 0)]));
    const recent = data.sessions
      .filter(isGraded)
      .sort((a, b) => (b.submit_time ?? '').localeCompare(a.submit_time ?? ''))
      .slice(0, 8)
      .map(s => ({ ...s, name: data.names[s.applicant_id] || '(이름 없음)', exam: titleOf.get(s.exam_id) ?? '', pass: Number(s.score_total) >= (passOf.get(s.exam_id) ?? 0) }));
    return { summary, hist, rows, qAvg, cAvg, passLine, recent, single };
  }, [data, scoped]);

  const examChoices = (exams ?? []).filter(e => includeTest || !e.is_test_mode);

  return (
    <div className="space-y-6">
      {/* 머리 + 필터(한 줄) */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[12px] font-medium text-muted-foreground">채점 · 결과</div>
          <h1 className="mt-0.5 text-[22px] font-semibold leading-tight tracking-tight">통계</h1>
          <p className="mt-1 text-[12.5px] text-muted-foreground">회차별 응시·채점 현황과 역량별 득점률입니다. 점수는 채점이 끝난 응시만 셉니다.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <Switch checked={includeTest} onCheckedChange={setIncludeTest} aria-label="테스트 회차 포함" />
            테스트 회차 포함
          </label>
          <Select value={selected} onValueChange={setSelected}>
            <SelectTrigger className="h-9 w-[300px] text-[12.5px]" aria-label="회차 선택">
              <SelectValue placeholder="회차 선택" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">전체 회차</SelectItem>
              {examChoices.map(e => (
                <SelectItem key={e.id} value={e.id}>{e.is_test_mode ? '[테스트] ' : ''}{e.title}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-[13px] text-destructive">통계를 불러오지 못했습니다: {error}</div>}

      {!view && !error && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-[92px] rounded-xl" />)}</div>
          <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(i => <Skeleton key={i} className="h-72 rounded-xl" />)}</div>
        </div>
      )}

      {view && view.summary.applicants === 0 && (
        <div className="rounded-xl border bg-card px-6 py-14 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground/60" />
          <p className="mt-3 text-[14px] font-medium">아직 응시 기록이 없습니다</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            {includeTest ? '선택한 범위에 응시가 없습니다.' : '테스트 회차는 통계에서 빠집니다. 체험 응시를 보려면 "테스트 회차 포함"을 켜세요.'}
          </p>
        </div>
      )}

      {view && view.summary.applicants > 0 && (
        <>
          {/* 핵심 숫자 */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="stats-kpis">
            <Kpi icon={Users} label="응시" value={view.summary.applicants} unit="명" />
            <Kpi icon={Send} label="제출 완료" value={view.summary.submitted} unit="명" sub={`응시의 ${pct(view.summary.submitted, view.summary.applicants)}%`} />
            <Kpi icon={ClipboardCheck} label="채점 완료" value={view.summary.graded} unit="명" sub={view.summary.pending ? `채점 대기 ${view.summary.pending}명` : '대기 없음'} subTone={view.summary.pending ? 'warn' : undefined} />
            <Kpi icon={Gauge} label="평균 점수" value={view.summary.avg ?? '–'} unit={view.summary.avg != null ? '점' : ''} sub={view.summary.median != null ? `중앙값 ${view.summary.median}점` : '채점 전'} />
            <Kpi icon={Target} label="기준 충족" value={view.summary.passRate ?? '–'} unit={view.summary.passRate != null ? '%' : ''} sub={view.summary.graded ? `${view.summary.passCount} / ${view.summary.graded}명` : '채점 전'} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* 점수 분포 */}
            <Panel title="점수 분포" note={view.passLine != null ? `진한 막대 = 기준 ${view.passLine}점 이상 구간` : '10점 단위 · 채점 완료 응시'}>
              {view.summary.graded === 0 ? <Empty text="채점이 끝나면 분포가 나타납니다." /> : (
                <div className="h-[240px]" data-testid="stats-histogram">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={view.hist} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barCategoryGap={2}>
                      <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={{ stroke: 'hsl(var(--border))' }} interval={0} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                      <Tooltip
                        cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }}
                        contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid hsl(var(--border))' }}
                        formatter={(v) => [`${v}명`, '응시자']}
                        labelFormatter={(l) => `${l}점`}
                      />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={44}>
                        {view.hist.map(b => (
                          <Cell key={b.label} fill={view.passLine == null || b.from >= view.passLine ? PRIMARY : PRIMARY_SOFT} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            {/* 역량별 평균 */}
            <Panel title="역량별 평균 득점률" note="채점 완료 응시자의 역량 득점률 평균">
              {view.cAvg.length === 0 ? (
                <Empty text="문항에 역량이 지정되지 않아 계산할 수 없습니다. 문제은행에서 문항별 역량을 지정하세요." />
              ) : (
                <div className="space-y-3" data-testid="stats-competencies">
                  {view.cAvg.map(c => <ScoreBar key={c.id} label={c.name} percent={c.avg} hint={`${c.n}명 기준`} />)}
                </div>
              )}
            </Panel>
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-[1.25fr_1fr]">
            {/* 회차별 현황 또는 문항별 평균 */}
            {!view.single ? (
              <Panel title="회차별 현황" note="응시 많은 순">
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]" data-testid="stats-exams">
                    <thead>
                      <tr className="border-b text-left text-[11.5px] text-muted-foreground">
                        <th className="py-2 font-medium">회차</th>
                        <th className="w-14 py-2 text-right font-medium">응시</th>
                        <th className="w-14 py-2 text-right font-medium">제출</th>
                        <th className="w-14 py-2 text-right font-medium">채점</th>
                        <th className="w-16 py-2 text-right font-medium">평균</th>
                        <th className="w-20 py-2 text-right font-medium">기준 충족</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.rows.map(r => (
                        <tr key={r.id} className="border-b last:border-0 hover:bg-muted/40">
                          <td className="py-2 pr-2">
                            <button type="button" onClick={() => setSelected(r.id)} className="text-left font-medium hover:text-primary hover:underline">
                              {r.is_test_mode && <span className="mr-1 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">테스트</span>}
                              {r.title}
                            </button>
                          </td>
                          <td className="py-2 text-right tabular-nums">{r.applicants}</td>
                          <td className="py-2 text-right tabular-nums">{r.submitted}</td>
                          <td className="py-2 text-right tabular-nums">{r.graded}{r.pending > 0 && <span className="ml-1 text-[10.5px] text-amber-700">+{r.pending}</span>}</td>
                          <td className="py-2 text-right tabular-nums">{r.avg ?? '–'}</td>
                          <td className="py-2 text-right tabular-nums">{r.passRate != null ? `${r.passRate}%` : '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">채점 칸의 +숫자는 제출했지만 아직 점수가 없는 응시입니다. 회차 이름을 누르면 그 회차만 봅니다.</p>
              </Panel>
            ) : (
              <Panel title="문항별 평균 득점률" note="낮은 문항일수록 응시자가 어려워한 문항">
                {view.qAvg.length === 0 ? <Empty text="배점이 있는 문항이 없습니다." /> : (
                  <div className="space-y-3" data-testid="stats-questions">
                    {view.qAvg.map(q => (
                      <ScoreBar key={q.id} label={`${q.order}. ${q.title}`} percent={q.percent} hint={q.n ? `${q.n}명 · ${q.points}점 만점` : '채점 전'} />
                    ))}
                  </div>
                )}
              </Panel>
            )}

            {/* 최근 채점 결과 */}
            <Panel title="최근 채점 결과" note="이름을 누르면 응시자 리포트">
              {view.recent.length === 0 ? <Empty text="채점이 끝난 응시가 없습니다." /> : (
                <ul className="divide-y" data-testid="stats-recent">
                  {view.recent.map(r => (
                    <li key={r.id}>
                      <Link to={`/admin/report/${r.id}`} className="group flex items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium group-hover:text-primary">{r.name}</div>
                          <div className="truncate text-[11.5px] text-muted-foreground">{r.exam}</div>
                        </div>
                        <span className="tabular-nums text-[14px] font-semibold">{Number(r.score_total)}<span className="ml-0.5 text-[11px] font-normal text-muted-foreground">점</span></span>
                        <PassChip pass={r.pass} />
                        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function Kpi({ icon: Icon, label, value, unit, sub, subTone }: {
  icon: typeof Users; label: string; value: number | string; unit: string; sub?: string; subTone?: 'warn';
}) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3.5">
      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><Icon className="h-3.5 w-3.5" />{label}</div>
      <div className="mt-1.5 flex items-baseline gap-0.5">
        <span className="text-[26px] font-semibold leading-none tracking-tight tabular-nums">{value}</span>
        <span className="text-[12px] text-muted-foreground">{unit}</span>
      </div>
      {sub && <div className={`mt-1.5 text-[11.5px] ${subTone === 'warn' ? 'text-amber-700' : 'text-muted-foreground'}`}>{sub}</div>}
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {note && <span className="text-[11.5px] text-muted-foreground">{note}</span>}
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-lg bg-muted/40 px-4 py-8 text-center text-[12.5px] text-muted-foreground">{text}</p>;
}
