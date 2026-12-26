import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, ChevronRight, Clock, Eye, FileClock, Minus, Plus, TrendingDown, TrendingUp } from 'lucide-react';
import { BarChart, Bar, Cell, LabelList, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * 관리자 홈 (/admin) — 운영 대시보드.
 *
 *   머리말   : 날짜 · 요금제 · 응시권 + 주요 행동 (조직 이름은 화면 맨 위 머리띠)
 *   지표 4개 : 진행 중 시험 · 이번 달 응시(전월 대비) · 채점 대기 · 평균 점수(합격률)
 *   추이     : 최근 8주 주간 응시 수 (단일 계열 막대)
 *   처리할 일: 채점 대기 · 오늘 시험 · 준비 중 회차 · 응시권 부족
 *   최근 회차: 회차별 응시 · 제출 · 평균 · 합격률
 * 숫자는 전부 현재 조직(activeOrgId)으로 좁힌다 — 여러 조직 소속이면 RLS 상 모두 보이기 때문.
 */

// subscriptions·plans 조인은 생성 타입의 관계 추론에 걸리지 않아 느슨한 클라이언트로 읽는다(BillingPage 와 같은 방식).
const db = supabase as unknown as SupabaseClient;

type Exam = { id: string; title: string; status: string; exam_date: string | null; duration_minutes: number; is_test_mode: boolean | null };
type Session = { id: string; exam_id: string; status: string; score_total: number | null; created_at: string; submit_time: string | null };
type Plan = { name: string; code: string } | null;
type Sub = { status: string; current_period_end: string | null; plans: Plan | Plan[] } | null;

const STATUS_LABEL: Record<string, string> = { draft: '준비 중', open: '접수 중', closed: '종료' };

const DAY = 86_400_000;
const fmtDate = (s: string | null) =>
  s ? new Date(s).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '일정 미정';

/** 이번 주 월요일 0시 기준으로 최근 n주 구간 */
function weekBuckets(n: number) {
  const now = new Date();
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return Array.from({ length: n }, (_, i) => {
    const start = new Date(monday.getTime() - (n - 1 - i) * 7 * DAY);
    return { start, end: new Date(start.getTime() + 7 * DAY), label: `${start.getMonth() + 1}/${start.getDate()}` };
  });
}

export default function AdminHomePage() {
  const { activeOrgId } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [exams, setExams] = useState<Exam[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sub, setSub] = useState<Sub>(null);
  const [seats, setSeats] = useState<number | null>(null);

  useEffect(() => {
    if (!activeOrgId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [examsRes, sessRes, subRes, orgRes, seatRes] = await Promise.all([
        supabase.from('exams').select('id, title, status, exam_date, duration_minutes, is_test_mode')
          .eq('org_id', activeOrgId).order('exam_date', { ascending: false }),
        supabase.from('exam_sessions').select('id, exam_id, status, score_total, created_at, submit_time')
          .eq('org_id', activeOrgId).order('created_at', { ascending: false }).limit(5000),
        db.from('subscriptions').select('status, current_period_end, plans(name, code)')
          .eq('org_id', activeOrgId).maybeSingle(),
        db.from('organizations').select('seat_enforced').eq('id', activeOrgId).maybeSingle(),
        db.rpc('org_seat_balance', { _org_id: activeOrgId }),
      ]);
      if (cancelled) return;
      setExams((examsRes.data ?? []) as Exam[]);
      setSessions(((sessRes.data ?? []) as Session[]).map((s) => ({ ...s, score_total: s.score_total == null ? null : Number(s.score_total) })));
      setSub((subRes.data as unknown as Sub) ?? null);
      // 응시권으로 과금되는 조직만 남은 수량을 보여 준다(0044). 아니면 숨긴다.
      setSeats((orgRes.data as { seat_enforced?: boolean } | null)?.seat_enforced ? ((seatRes.data as number | null) ?? 0) : null);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [activeOrgId]);

  const m = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const thisMonth = sessions.filter((s) => new Date(s.created_at) >= monthStart).length;
    const lastMonth = sessions.filter((s) => { const d = new Date(s.created_at); return d >= prevMonthStart && d < monthStart; }).length;
    const toGrade = sessions.filter((s) => s.status === 'submitted');
    const oldestWait = toGrade.reduce<number | null>((acc, s) => {
      const t = new Date(s.submit_time ?? s.created_at).getTime();
      return acc == null || t < acc ? t : acc;
    }, null);
    const graded = sessions.filter((s) => (s.status === 'passed' || s.status === 'failed') && s.score_total != null);
    const avg = graded.length ? Math.round((graded.reduce((a, s) => a + (s.score_total ?? 0), 0) / graded.length) * 10) / 10 : null;
    const passRate = graded.length ? Math.round((graded.filter((s) => s.status === 'passed').length / graded.length) * 100) : null;
    const open = exams.filter((e) => e.status === 'open');
    const upcoming = open
      .filter((e) => e.exam_date && new Date(e.exam_date).getTime() > now.getTime() - 3 * 3600_000)
      .sort((a, b) => new Date(a.exam_date!).getTime() - new Date(b.exam_date!).getTime())[0];
    const todayStr = now.toDateString();
    const today = exams.filter((e) => e.exam_date && new Date(e.exam_date).toDateString() === todayStr && e.status !== 'closed');
    const drafts = exams.filter((e) => e.status === 'draft');

    const weeks = weekBuckets(8).map((w) => ({
      label: w.label,
      count: sessions.filter((s) => { const d = new Date(s.created_at); return d >= w.start && d < w.end; }).length,
    }));

    const byExam = new Map<string, Session[]>();
    for (const s of sessions) byExam.set(s.exam_id, [...(byExam.get(s.exam_id) ?? []), s]);
    const recent = exams.slice(0, 6).map((e) => {
      const ss = byExam.get(e.id) ?? [];
      const done = ss.filter((s) => ['submitted', 'passed', 'failed'].includes(s.status));
      const g = ss.filter((s) => (s.status === 'passed' || s.status === 'failed') && s.score_total != null);
      return {
        ...e,
        applied: ss.length,
        submitted: done.length,
        avg: g.length ? Math.round(g.reduce((a, s) => a + (s.score_total ?? 0), 0) / g.length) : null,
        pass: g.length ? Math.round((g.filter((s) => s.status === 'passed').length / g.length) * 100) : null,
      };
    });

    return { thisMonth, lastMonth, toGrade: toGrade.length, oldestWait, avg, passRate, gradedCount: graded.length, open, upcoming, today, drafts, weeks, recent };
  }, [exams, sessions]);

  const planRow = Array.isArray(sub?.plans) ? sub?.plans[0] : sub?.plans;
  const planName = sub?.status === 'active' ? (planRow?.name ?? 'Pro') : 'Free';
  const seatLow = seats !== null && sub?.status !== 'active' && seats <= 5;

  const delta = m.thisMonth - m.lastMonth;
  const DeltaIcon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  const waitDays = m.oldestWait ? Math.floor((Date.now() - m.oldestWait) / DAY) : null;

  const kpis = [
    {
      label: '진행 중 시험', value: m.open.length, unit: '개', to: '/admin/exams',
      sub: m.upcoming ? `다음: ${fmtDate(m.upcoming.exam_date)}` : '예정된 회차 없음',
    },
    {
      label: '이번 달 응시', value: m.thisMonth, unit: '명', to: '/admin/stats',
      sub: (
        <span className="inline-flex items-center gap-1">
          <DeltaIcon className="h-3 w-3" /> 전월 대비 {delta > 0 ? '+' : ''}{delta}명
        </span>
      ),
    },
    {
      label: '채점 대기', value: m.toGrade, unit: '건', to: '/admin/grading', late: waitDays != null && waitDays >= 3,
      sub: m.toGrade > 0 ? `가장 오래된 제출 ${waitDays === 0 ? '오늘' : `${waitDays}일 전`}` : '모두 채점 완료',
    },
    {
      label: '평균 점수', value: m.avg ?? '–', unit: m.avg != null ? '점' : '', to: '/admin/stats',
      sub: m.passRate != null ? `합격률 ${m.passRate}% · 채점 ${m.gradedCount}건` : '채점된 응시 없음',
    },
  ];

  const todos = [
    m.toGrade > 0 && { icon: Check, title: `채점 대기 ${m.toGrade}건`, desc: '제출된 답안의 채점 상태를 확인하세요.', to: '/admin/grading' },
    m.today.length > 0 && { icon: Clock, title: `오늘 시험 ${m.today.length}개`, desc: m.today.map((e) => e.title).join(', '), to: '/examiner/monitor' },
    m.drafts.length > 0 && { icon: FileClock, title: `준비 중 회차 ${m.drafts.length}개`, desc: '문항 배정과 응시자 초대를 마무리하세요.', to: '/admin/exams' },
    seatLow && { icon: AlertTriangle, warn: true, title: seats === 0 ? '응시권 소진' : `응시권 ${seats}명분 남음`, desc: '새 응시자를 받으려면 응시권을 충전하세요.', to: '/admin/billing' },
  ].filter(Boolean) as { icon: typeof Check; warn?: boolean; title: string; desc: string; to: string }[];

  const maxWeek = Math.max(4, ...m.weeks.map((w) => w.count));
  const link = 'inline-flex items-center gap-1.5 text-[14px] font-semibold text-primary hover:underline';

  return (
    <div>
      {/* 머리말 */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight">운영 대시보드</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[13.5px] text-muted-foreground">
            <span>{new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })} · 이번 달 운영 현황입니다.</span>
            <Link to="/admin/billing" className="hover:text-foreground hover:underline">요금제 {planName}</Link>
            {seats !== null && sub?.status !== 'active' && (
              <Link to="/admin/billing" className={cn('hover:text-foreground hover:underline', seatLow && 'font-semibold text-warning')}>
                응시권 {seats}명분 남음
              </Link>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2.5">
          <Button asChild variant="outline" size="sm">
            <Link to="/examiner/monitor"><Eye strokeWidth={1.7} /> 실시간 모니터링</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/admin/exams"><Plus strokeWidth={1.7} /> 시험 만들기</Link>
          </Button>
          <Button asChild size="sm">
            <Link to="/admin/grading">채점 관리 <ArrowRight strokeWidth={1.7} /></Link>
          </Button>
        </div>
      </header>

      {/* 지표 */}
      <section className="mt-6 grid grid-cols-2 gap-y-5 rounded-xl border bg-card py-5 lg:grid-cols-4" data-testid="admin-kpis">
        {kpis.map((k, i) => (
          <Link key={k.label} to={k.to} className={cn('group px-6', i % 2 === 0 && 'border-r', i === 1 && 'lg:border-r')}>
            <div className="text-[14px] text-muted-foreground group-hover:text-foreground">{k.label}</div>
            {loading ? (
              <Skeleton className="mt-2 h-9 w-16" />
            ) : (
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[32px] font-semibold leading-tight tracking-[-0.035em]">{k.value}</span>
                <span className="text-[15px]">{k.unit}</span>
              </div>
            )}
            <div className={cn('mt-0.5 truncate text-[12.5px] text-muted-foreground', k.late && 'font-medium text-warning')}>{loading ? ' ' : k.sub}</div>
          </Link>
        ))}
      </section>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        {/* 추이 */}
        <section className="rounded-xl border bg-card px-6 pb-4 pt-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[18px] font-semibold">주간 응시 추이</h2>
            <Link to="/admin/stats" className="text-[13px] text-muted-foreground hover:text-foreground hover:underline">최근 8주 · 응시 신청 기준</Link>
          </div>
          <div className="mt-4 h-[164px]" role="img" aria-label={`주간 응시 수: ${m.weeks.map((w) => `${w.label} ${w.count}명`).join(', ')}`}>
            {loading ? (
              <Skeleton className="h-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={m.weeks} margin={{ top: 18, right: 6, left: 6, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                  <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'hsl(var(--border))' }} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} />
                  <YAxis hide domain={[0, maxWeek]} />
                  <Tooltip
                    cursor={{ fill: 'hsl(var(--muted))' }}
                    contentStyle={{ borderRadius: 8, border: '1px solid hsl(var(--border))', background: 'hsl(var(--popover))', fontSize: 12.5 }}
                    labelStyle={{ color: 'hsl(var(--muted-foreground))' }}
                    itemStyle={{ color: 'hsl(var(--foreground))' }}
                    formatter={(v: number) => [`${v}명`, '응시']}
                    labelFormatter={(l) => `${l} 주`}
                  />
                  {/* 이번 주만 파랑, 지난 주는 회색 */}
                  <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                    {m.weeks.map((w, i) => <Cell key={w.label} fill={i === m.weeks.length - 1 ? 'hsl(var(--primary))' : 'hsl(var(--chart-idle))'} />)}
                    <LabelList dataKey="count" position="top" offset={6} style={{ fontSize: 12, fontWeight: 560, fill: 'hsl(var(--foreground))' }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        {/* 처리할 일 */}
        <section className="rounded-xl border bg-card px-6 pb-3 pt-5" data-testid="admin-todos">
          <h2 className="text-[18px] font-semibold">처리할 일</h2>
          <div className="mt-1.5 divide-y">
            {loading ? (
              [0, 1].map((i) => <div key={i} className="py-4"><Skeleton className="h-9 w-full" /></div>)
            ) : todos.length === 0 ? (
              <div className="py-8 text-center">
                <div className="text-[14px] font-medium">처리할 일이 없습니다</div>
                <div className="mt-1 text-[13px] text-muted-foreground">새 회차를 만들어 응시자를 초대해 보세요</div>
              </div>
            ) : (
              todos.map((t) => (
                <Link key={t.title} to={t.to} className="group flex items-center gap-3 py-3.5">
                  <t.icon className={cn('h-[18px] w-[18px] shrink-0', t.warn && 'text-warning')} strokeWidth={1.7} />
                  <div className="min-w-0 flex-1">
                    <div className={cn('text-[15px] group-hover:underline', t.warn && 'font-semibold text-warning')}>{t.title}</div>
                    <div className="truncate text-[13px] text-muted-foreground">{t.desc}</div>
                  </div>
                  <ChevronRight className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                </Link>
              ))
            )}
          </div>
        </section>
      </div>

      {/* 최근 회차 */}
      <section className="mt-8" data-testid="admin-recent">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[18px] font-semibold">최근 회차</h2>
          <Link to="/admin/exams" className={link}>전체 보기 <ArrowRight className="h-4 w-4" strokeWidth={1.7} /></Link>
        </div>
        {loading ? (
          <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
        ) : m.recent.length === 0 ? (
          <div className="flex flex-col items-center gap-3 border-y py-10 text-center">
            <div className="text-[14px] text-muted-foreground">아직 만든 회차가 없습니다</div>
            <Button asChild size="sm" variant="outline"><Link to="/admin/exams">첫 시험 만들기</Link></Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[14px]">
              <thead>
                <tr className="border-b bg-muted text-left text-[13px] text-muted-foreground">
                  <th className="px-4 py-3 font-medium">시험명</th>
                  <th className="px-4 py-3 font-medium">상태</th>
                  <th className="px-4 py-3 font-medium">일시</th>
                  <th className="px-4 py-3 text-right font-medium">응시</th>
                  <th className="px-4 py-3 text-right font-medium">제출</th>
                  <th className="px-4 py-3 text-right font-medium">평균</th>
                  <th className="px-4 py-3 text-right font-medium">합격률</th>
                </tr>
              </thead>
              <tbody className="divide-y border-b">
                {m.recent.map((e) => (
                  <tr key={e.id} className="cursor-pointer hover:bg-muted" onClick={() => navigate('/admin/exams')}>
                    <td className="max-w-[320px] px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">{e.title}</span>
                        {e.is_test_mode && <span className="shrink-0 rounded border px-1 text-[11px] text-muted-foreground">테스트</span>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{STATUS_LABEL[e.status] ?? STATUS_LABEL.draft}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{fmtDate(e.exam_date)} · {e.duration_minutes}분</td>
                    <td className="px-4 py-3 text-right">{e.applied}명</td>
                    <td className="px-4 py-3 text-right">{e.submitted}명</td>
                    <td className="px-4 py-3 text-right">{e.avg != null ? `${e.avg}점` : '–'}</td>
                    <td className="px-4 py-3 text-right">{e.pass != null ? `${e.pass}%` : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {m.toGrade > 0 && waitDays != null && waitDays >= 3 && (
        <p className="mt-5 flex items-center gap-2 text-[13px] font-medium text-warning" role="status">
          <AlertTriangle className="h-4 w-4" /> 3일 넘게 채점되지 않은 제출이 있습니다. 응시자 안내 일정을 확인하세요.
        </p>
      )}
    </div>
  );
}
