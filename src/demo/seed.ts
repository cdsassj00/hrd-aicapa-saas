// 공개 체험용 가짜 데이터 — 실존 기관·인물이 아니다. 화면이 실제처럼 채워지도록 한 조직의 한 회차를 만든다.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Tables, RpcHandler, FnHandler } from './fakeSupabase';

export const ORG_ID = 'demo-org';
export const EXAM_ID = 'demo-exam';
export const APPLICANT_SESSION = 'demo-session';
export const APPLICANT_USER = { id: 'demo-applicant', email: 'applicant@demo.ai-hrd.com', name: '체험 응시자' };
export const ADMIN_USER = { id: 'demo-admin', email: 'admin@demo.ai-hrd.com', name: '체험 관리자' };

const now = Date.now();
const iso = (offsetMin: number) => new Date(now + offsetMin * 60_000).toISOString();

const TASK_CSV = [
  'order_id,customer_id,category,amount,status,ship_days',
  'O-0001,C-1042,생활가전,"₩289,000",완료,2',
  'O-0002,C-0877,패션,"₩54,000",완료,4',
  'O-0003,C-1042,식품,"₩23,500",,1',
  'O-0004,C-0311,뷰티,"₩41,000",취소,',
  'O-0005,C-0877,도서,"₩18,900",완료,3',
].join('\n') + '\n… (체험용 일부 — 실제 과제는 320행)\n';

// 체험 AI(demo-chat)가 이 수치를 그대로 말한다 — 바꾸면 supabase/functions/demo-chat/index.ts 의 SYSTEM 도 함께 바꾼다.
export const OUTPUTS: Record<string, string> = {
  'category_stats.csv': 'category,orders,revenue,avg_ship_days\n생활가전,64,18420000,2.1\n패션,71,9870000,3.4\n식품,58,6230000,1.6\n뷰티,46,5110000,2.8\n도서,32,1290000,2.3\n',
  'summary.md': '# 2분기 주문 분석 요약 (체험 예시)\n\n- 대상: status = 완료 271건 (결측 4건 제외)\n- 매출 1위: 생활가전 18,420,000원\n- 가장 빠른 배송: 식품 평균 1.6일\n- 재구매 고객 비율: 34.7% (customer_id 기준 2회 이상)\n',
};

const QUESTIONS = [
  {
    id: 'dq1', type: 'multiple_choice', max_score: 10, category: 'ethics', difficulty: 'easy', tool_req: 'chat',
    content: '생성형 AI에 업무 자료를 넣기 전에 **가장 먼저** 확인해야 할 것은 무엇입니까?',
    options: ['응답 속도가 빠른 모델인지', '자료에 개인정보·기밀이 들어 있는지', '프롬프트 길이 제한', '결과물의 글꼴'],
    correct_answer: '자료에 개인정보·기밀이 들어 있는지',
  },
  {
    id: 'dq2', type: 'short_answer', max_score: 15, category: 'verification', difficulty: 'medium', tool_req: 'chat',
    content: 'AI가 만든 통계 수치를 보고서에 쓰기 전에 사실 여부를 확인하는 방법을 **두 가지** 적으세요.',
  },
  {
    id: 'dq3', type: 'essay', max_score: 25, category: 'prompting', difficulty: 'medium', tool_req: 'chat',
    content: '신규 강좌의 강의계획서 초안을 AI로 만들 때 쓸 지시문(프롬프트)을 작성하세요.\n\n### 상황\n신규 강좌의 강의계획서 초안을 AI로 만들려고 합니다.\n\n### 과제\nAI에게 줄 **지시문(프롬프트)** 을 작성하세요. 역할·맥락·출력 형식·제약 조건이 드러나야 합니다.',
  },
  {
    id: 'dq4', type: 'work_based', max_score: 50, category: 'analysis', difficulty: 'hard', tool_req: 'code_sandbox',
    content: '주문 데이터를 AI 작업 공간에서 정제·집계해 결과 파일을 제출하세요.\n\n### 상황\n당신은 이커머스 회사의 데이터 담당자입니다. 첨부된 **2분기 주문 데이터(320행)** 는 통화기호·결측이 섞여 있어 그대로는 계산할 수 없습니다.\n\n### 과제\n오른쪽 **AI 작업 공간**에서 AI에게 데이터를 정제·집계시켜 아래 3가지를 산출하고, 결과물을 [제출] 칸에서 고르세요.\n\n1. `완료` 주문만 대상으로 카테고리별 매출 합계 · 평균 배송일\n2. 매출 1위 카테고리와 가장 빠른 배송 카테고리\n3. 재구매(2회 이상) 고객 비율 — 산출 기준을 리포트에 명시\n\n> 파이썬을 몰라도 됩니다. AI에게 **무엇을·왜** 시키는지가 평가 대상입니다.',
  },
];

// 플랫폼 기본 'AI 활용 6대 역량'(0022)과 같은 이름·코드
const COMPS = [
  { id: 'dcA', name: '자기주도 과업완수 역량', code: 'CAP.A', sort_order: 10 },
  { id: 'dcB', name: '과업 구조화 역량', code: 'CAP.B', sort_order: 20 },
  { id: 'dcC', name: '업무 자동화 역량', code: 'CAP.C', sort_order: 30 },
  { id: 'dcD', name: '산출물 재현·변환 역량', code: 'CAP.D', sort_order: 40 },
  { id: 'dcE', name: '비판적 검증 역량', code: 'CAP.E', sort_order: 50 },
  { id: 'dcF', name: '전략기획·커뮤니케이션 역량', code: 'CAP.F', sort_order: 60 },
  { id: 'dcL', name: 'AI 리터러시', code: 'LIT', sort_order: 70 },
].map(c => ({ ...c, parent_id: null, framework_id: 'demo-fw' }));
const LINKS = [
  ['dq1', 'dcL'], ['dq2', 'dcE'], ['dq3', 'dcB'], ['dq4', 'dcA'], ['dq4', 'dcC'], ['dq4', 'dcD'], ['dq4', 'dcE'], ['dq4', 'dcF'],
].map(([question_id, competency_id]) => ({ question_id, competency_id, weight: 1 }));

const NAMES = ['김서연', '이도윤', '박지후', '최하은', '정민준', '강서준', '조예린', '윤지아', '장하준', '임수아', '한도현', '오지민', '서유나', '신우진', '권나윤', '황시우', '안채원', '송태윤'];
const DEPTS = ['경영학과', '컴퓨터공학과', '간호학과', '사회복지학과', '디자인학과', '교육학과'];

function seedTables(mode: 'applicant' | 'admin'): Tables {
  let seed = 11;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const t: Tables = {
    organizations: [{ id: ORG_ID, name: '(체험) 한빛대학교', slug: 'demo', created_at: iso(-60 * 24 * 30) }],
    plans: [{ id: 'plan-pro', code: 'pro', name: 'Pro', monthly_price: 319000, included_seats: 10 }],
    subscriptions: [{ id: 'sub-1', org_id: ORG_ID, plan_id: 'plan-pro', status: 'active', current_period_end: iso(60 * 24 * 20) }],
    exams: [{
      id: EXAM_ID, org_id: ORG_ID, title: '2026 교원 채용 AI 활용 역량평가 (체험)', description: '교원 채용 지원자의 AI 활용 역량을 작업형 과제로 확인합니다.',
      status: 'open', exam_date: iso(-30), duration_minutes: 60, pass_score: 70, is_test_mode: false, onsite_mode: false,
      phased_enabled: false, use_absolute_end: false, proctoring: true, require_identity: false, skip_face_match: true,
      custom_texts: {}, alert_event_types: ['tab_switch', 'face_missing', 'multiple_faces'], registration_mode: 'invite_only',
      entry_start_minutes: 30, created_at: iso(-60 * 24 * 3),
    }],
    questions: QUESTIONS.map((q, i) => ({ ...q, org_id: ORG_ID, points: q.max_score, status: 'approved', tags: [], attachments: [], set_id: null, created_at: iso(-60 * 24 * 10 + i) })),
    exam_questions: QUESTIONS.map((q, i) => ({ id: `eq${i}`, org_id: ORG_ID, exam_id: EXAM_ID, question_id: q.id, order_num: i + 1, points_override: null })),
    competencies: COMPS,
    question_competencies: LINKS,
    question_fixtures: [{ question_id: 'dq4', path: 'orders_2026Q2.csv', mime_type: 'text/csv', content: TASK_CSV }],
    profiles: [
      { id: APPLICANT_USER.id, name: APPLICANT_USER.name },
      { id: ADMIN_USER.id, name: ADMIN_USER.name },
      ...NAMES.map((name, i) => ({ id: `du${i}`, name, organization: DEPTS[i % DEPTS.length] })),
    ],
    org_members: [
      { id: 'm-admin', org_id: ORG_ID, user_id: ADMIN_USER.id, role: 'org_admin', status: 'active', display_name: ADMIN_USER.name, department: '교무처', position: '팀장' },
      { id: 'm-app', org_id: ORG_ID, user_id: APPLICANT_USER.id, role: 'applicant', status: 'active', display_name: APPLICANT_USER.name },
      ...NAMES.map((name, i) => ({ id: `m${i}`, org_id: ORG_ID, user_id: `du${i}`, role: 'applicant', status: 'active', display_name: name, department: DEPTS[i % DEPTS.length], position: '지원자' })),
    ],
    exam_sessions: [], answers: [], monitoring_events: [], exam_agent_sessions: [], exam_agent_artifacts: [],
    exam_chat_messages: [], exam_announcements: [], recording_chunks: [], grading_jobs: [], exam_invitations: [], org_invitations: [],
    grade_levels: [], certifications: [], report_insights: [],
  };

  // 응시자 18명 — 채점 완료 13 · 채점 대기 2 · 응시 중 3
  // 감독관이 플래그한 응시 — 정민준(4, 채점 완료) · 안채원(16, 응시 중 · 복수 인원 감지). 모니터링 요약의 '이상징후 세션'에 잡힌다
  const FLAGGED = [4, 16];
  NAMES.forEach((_, i) => {
    const id = `ds${i}`;
    const inProgress = i >= 15;
    const graded = i < 13;
    const ratios = QUESTIONS.map(() => Math.min(1, Math.max(0.2, 0.5 + rnd() * 0.5 - (i % 4) * 0.05)));
    const score = graded ? Math.round(QUESTIONS.reduce((a, q, k) => a + q.max_score * ratios[k], 0)) : null;
    t.exam_sessions.push({
      id, exam_id: EXAM_ID, org_id: ORG_ID, applicant_id: `du${i}`,
      status: inProgress ? 'in_progress' : graded ? (score! >= 70 ? 'passed' : 'failed') : 'submitted',
      score_total: score, start_time: iso(-55 + i), submit_time: inProgress ? null : iso(-10 + i - 18),
      submit_reason: inProgress ? null : 'manual', is_flagged: FLAGGED.includes(i), grade_level_id: null, created_at: iso(-60),
    });
    if (!inProgress) {
      QUESTIONS.forEach((q, k) => t.answers.push({
        id: `da${i}-${k}`, session_id: id, question_id: q.id, org_id: ORG_ID,
        content: q.type === 'multiple_choice' ? (ratios[k] > 0.5 ? q.correct_answer : q.options![0]) : '(체험용 답안)',
        score: graded ? Math.round(q.max_score * ratios[k]) : null,
        feedback: graded && q.type === 'work_based' ? '정제 기준(통화기호·결측)을 명시하고 AI 결과를 표본 검산으로 확인했다. 재구매율 산출 기준 설명이 다소 부족하다.' : null,
      }));
    }
    t.exam_agent_sessions.push({ id: `dag${i}`, session_id: id, question_id: 'dq4', org_id: ORG_ID, turn_count: 6, prompt_tokens: 9000 + i * 700, completion_tokens: 4000 + i * 300, created_at: iso(-50) });
    if (!inProgress) t.exam_agent_artifacts.push({ id: `dar${i}`, org_id: ORG_ID, agent_id: `dag${i}`, sandbox_path: '/home/user/work/category_stats.csv', submitted: true });
  });
  // 초대 명단 — 응시한 18명 + 아직 접속하지 않은 2명 (감독 화면 '초대 인원 · 접속 현황', 수강생 관리)
  [...NAMES, '문하린', '배준서'].forEach((name, i) => t.exam_invitations.push({
    id: `dinv${i}`, exam_id: EXAM_ID, org_id: ORG_ID, email: `du${i}@demo.ai-hrd.com`, name,
    session_id: i < NAMES.length ? `ds${i}` : null, code_hash: `demo-${i}`,
    sent_at: iso(-60 * 24 * 2), accepted_at: i < NAMES.length ? iso(-60 * 24) : null, created_at: iso(-60 * 24 * 2),
  }));
  const events = ['tab_switch', 'face_missing', 'tab_switch', 'multiple_faces', 'tab_switch'];
  events.forEach((e, i) => t.monitoring_events.push({ id: `dme${i}`, session_id: `ds${[4, 4, 9, 16, 2][i]}`, org_id: ORG_ID, event_type: e, detected_at: iso(-40 + i * 6), created_at: iso(-40 + i * 6), details: {}, question_number: [2, 2, 1, 3, 2][i] }));

  // 채점 끝난 응시자 절반은 AI 심화 분석이 이미 만들어진 상태로 둔다(나머지는 '분석 만들기' 버튼 체험)
  t.exam_sessions.filter(x => x.score_total != null).forEach((x, i) => {
    if (i % 2 === 0) t.report_insights.push({ id: `dri${i}`, org_id: ORG_ID, session_id: x.id, payload: demoInsights(i), created_at: iso(-5) });
  });

  if (mode === 'applicant') {
    t.exam_sessions.push({ id: APPLICANT_SESSION, exam_id: EXAM_ID, org_id: ORG_ID, applicant_id: APPLICANT_USER.id, status: 'in_progress', start_time: iso(0), created_at: iso(0) });
  }
  return t;
}

/** 체험용 심화 분석 — 실제 분석과 같은 모양(v2). 과제(주문 데이터 정제·집계 → 요약 보고)의 결과물을 짚는다 */
function demoInsights(i: number) {
  const careful = i % 3 !== 1;
  const rubric = (strong: string, adequate: string, weak: string) => ({ strong, adequate, weak });
  return {
    version: 2,
    turn_count: 6,
    turn_tags: [
      { turn: 1, tags: careful ? ['explore', 'define'] : ['delegate'] },
      { turn: 2, tags: ['instruct', 'decompose'] },
      { turn: 3, tags: careful ? ['verify'] : ['instruct'] },
      { turn: 4, tags: ['revise', 'judge'] },
      { turn: 5, tags: ['verify'] },
      { turn: 6, tags: ['synthesize'] },
    ],
    process_summary: careful
      ? '바로 집계를 시키지 않고 결측·통화기호 상태부터 확인하게 한 뒤 정제 규칙을 직접 정했다. 1차 집계에서 취소 주문이 섞인 것을 찾아 다시 계산하게 했다.'
      : '첫 지시에서 과제 전체를 맡겼고 정제 규칙은 AI가 정한 것을 받아들였다. 후반에 배송일 결측 처리를 바로잡았다.',
    key_moments: careful
      ? [
          { turn: 1, tag: 'explore', note: '집계 전에 열별 결측 수와 금액 표기 형식을 먼저 보여 달라고 했다' },
          { turn: 3, tag: 'verify', note: '카테고리 합계가 전체 매출과 맞는지 검산을 요구했다' },
          { turn: 4, tag: 'revise', note: '취소 주문이 합계에 들어간 것을 짚어 완료 주문만 다시 집계하게 했다' },
        ]
      : [
          { turn: 1, tag: 'delegate', note: '"과제 다 해줘" — 기준 없이 전체를 맡겼다' },
          { turn: 4, tag: 'revise', note: '배송일 결측을 0일로 처리한 것을 찾아 제외하게 했다' },
        ],
    competency_judgments: [
      { code: 'CAP.A', level: 4, rationale: '요구 산출물 3개를 모두 냈고, 금액 변환 오류를 원인 확인 후 다시 실행해 끝냈다.',
        evidence: [{ source: '실행', ref: '턴 2', text: '숫자 변환 실패 → 정규식으로 다시 처리해 성공' }, { source: '결과물', ref: 'category_stats.csv', text: '요구한 열(매출·평균 배송일)을 모두 포함' }] },
      { code: 'CAP.B', level: careful ? 3 : 1, rationale: careful ? '첫 지시에 대상(완료 주문)과 산출 형식을 밝혔으나 재구매 정의는 뒤늦게 정했다.' : '맥락 없이 통째로 맡겼고, 재구매 정의가 결과물에 없다.',
        evidence: [{ source: '대화', ref: '턴 1', text: careful ? '"완료 주문만, 카테고리별 합계와 평균 배송일 표로"' : '"과제 다 해줘"' }, { source: '결과물', ref: 'summary.md', text: '재구매율의 기간·고객 기준 정의 없음' }] },
      { code: 'CAP.E', level: careful ? 4 : 2, rationale: careful ? '합계 대조로 취소 주문 혼입을 스스로 찾아 바로잡았다.' : '확인은 한 번뿐이고 정제 규칙은 그대로 받아들였다.',
        evidence: careful
          ? [{ source: '대화', ref: '턴 3', text: '카테고리 합계와 전체 매출 대조 요구' }, { source: '대화', ref: '턴 4', text: '취소 주문 제외 후 재집계 지시' }]
          : [{ source: '대화', ref: '턴 4', text: '배송일 결측 0 처리만 바로잡음' }] },
      { code: 'CAP.F', level: 2, rationale: '결론은 있으나 숫자 나열 위주이고, 그래서 무엇을 할지(실행안)가 없다.',
        evidence: [{ source: '결과물', ref: 'summary.md', text: '매출 1위·배송 1위·재구매율을 나열하고 끝남' }] },
    ],
    strengths: careful
      ? [
          { text: '집계 전에 데이터 상태(결측·통화기호)부터 확인하는 순서가 분명했다', competency: 'CAP.B', ref: '턴 1' },
          { text: 'AI 결과를 그대로 쓰지 않고 합계 검산으로 오류를 찾아냈다', competency: 'CAP.E', ref: '턴 3~4' },
        ]
      : [{ text: '배송일 결측이 평균을 낮춘다는 점을 스스로 찾아 바로잡았다', competency: 'CAP.E', ref: '턴 4' }],
    risks: [
      { text: '보고서가 수치 나열로 끝나 의사결정에 바로 쓰기 어렵다', competency: 'CAP.F', ref: 'summary.md' },
      { text: '재구매율의 기준(기간·고객 식별)을 밝히지 않았다', competency: 'CAP.B', ref: 'summary.md' },
    ],
    interview: {
      goal: careful
        ? '분석은 꼼꼼하다. 이 숫자로 무엇을 결정하자는 것인지 — 결론을 실행안으로 이어 갈 수 있는지 확인한다.'
        : '결과물을 스스로 이해하고 있는지부터 확인한다. AI가 정한 규칙을 자기 말로 설명하지 못하면 다음 단계로 가지 않는다.',
      questions: [
        {
          type: 'ownership', competency: 'CAP.A',
          question: '자료를 보지 않고, 제출한 요약 보고서의 핵심 결론 세 가지와 각 숫자가 어떻게 나왔는지 2분 안에 설명해 주세요.',
          why: 'summary.md 의 수치(완료 271건, 생활가전 1,842만 원, 재구매 34.7%)를 본인이 이해하고 있는지 — AI 결과물을 옮겨 적은 것인지 가린다',
          probes: ['271건은 전체 320건에서 무엇을 뺀 숫자인가요?', '그중 가장 자신 없는 숫자는 무엇이고, 왜인가요?'],
          rubric: rubric('세 결론과 계산 경로(제외 기준·집계 단위)를 막힘없이 설명하고, 약한 숫자를 스스로 짚는다', '결론은 말하지만 계산 경로 일부를 기억하지 못한다', '"AI가 계산했다"고만 하거나 수치를 틀리게 말한다'),
        },
        {
          type: 'deep_dive', competency: 'CAP.B',
          question: '재구매 고객 비율을 34.7%라고 보고하셨습니다. "재구매"를 어떻게 정의했고, 그 정의가 이 회사 의사결정에 맞는 이유는 무엇인가요?',
          why: '보고서에 정의가 없다. 지표 정의는 결론을 바꾸는 판단이다(분기 내 2회 vs 기간 무관, 취소 포함 여부)',
          probes: ['정의를 "최근 90일 내 재구매"로 바꾸면 숫자는 오를까요, 내릴까요?', '취소 후 재주문한 고객은 어떻게 셌나요?'],
          rubric: rubric('정의와 대안 정의를 비교하고, 목적(충성 고객 파악 등)에 맞는 정의를 근거와 함께 고른다', '정의는 설명하지만 다른 정의와 비교하지 못한다', '정의를 생각해 본 적이 없거나 AI 기본값이라고 답한다'),
        },
        {
          type: 'deep_dive', competency: 'CAP.E',
          question: '배송일 결측 주문을 어떻게 처리했는지, 그 처리 때문에 "식품이 가장 빠르다"는 결론이 뒤집힐 가능성은 없는지 설명해 주세요.',
          why: '결측 처리 방식에 따라 카테고리별 평균 배송일 순위가 바뀔 수 있다(식품 1.6일 vs 생활가전 2.1일 차이가 작다)',
          probes: ['결측이 특정 카테고리에 몰려 있었나요?', '이 결론을 팀장에게 말하기 전에 무엇을 더 확인하겠습니까?'],
          rubric: rubric('결측 분포를 확인했거나, 확인해야 할 이유와 방법을 구체적으로 말한다(민감도 확인 등)', '처리 방법은 말하지만 결론에 미치는 영향은 생각해 보지 않았다', '결측 처리 방식을 모르거나 결론에 영향이 없다고 근거 없이 답한다'),
        },
        {
          type: 'tradeoff', competency: 'CAP.F',
          question: '이 분석을 바탕으로 다음 분기 마케팅 예산을 한 카테고리에 더 준다면 어디에 주겠습니까? 매출 1위 생활가전 대신 다른 곳을 고른다면 그 이유는요?',
          why: '보고서가 수치 나열로 끝났다. 숫자를 결정으로 옮기는 판단과 포기하는 것을 말할 수 있는지 본다',
          probes: ['그 선택으로 포기하는 것은 무엇인가요?', '선택이 틀렸다는 것을 몇 주 안에 어떤 지표로 알 수 있나요?'],
          rubric: rubric('선택·근거·포기한 대안·확인 지표를 함께 말한다(예: 재구매율 높은 카테고리의 성장 여력)', '선택과 근거는 있으나 위험·확인 방법이 없다', '"매출 1위라서"처럼 데이터 한 줄만으로 답한다'),
        },
        {
          type: 'transfer', competency: 'CAP.C',
          question: '이 분석을 매달 반복해야 한다면, 무엇을 어떻게 바꿔 두겠습니까? 다음 달 데이터 형식이 조금 달라진다면요?',
          why: '이번 작업은 일회성 대화로 끝났다. 반복 업무로 만들 수 있는지(규칙화·검증 자동화) 본다',
          probes: ['다음 달 담당자가 바뀌어도 같은 결과가 나오게 하려면 무엇을 남겨야 하나요?'],
          rubric: rubric('정제 규칙·검산 절차를 코드나 체크리스트로 남기고, 형식 변화를 감지하는 확인을 넣겠다고 말한다', '매달 같은 지시를 다시 하겠다고 한다', '반복을 고려하지 않는다'),
        },
        {
          type: 'ai_reflection', competency: 'CAP.E',
          question: careful ? 'AI가 처음 준 카테고리 합계를 믿지 않은 이유는 무엇이었나요?' : 'AI가 정한 금액 변환 규칙을 그대로 쓰셨는데, 그 규칙이 틀릴 수 있는 경우는 무엇이었을까요?',
          why: careful ? '턴 3에서 검산을 요구한 판단이 습관인지 우연인지 확인한다' : '턴 1에서 전체를 맡긴 뒤 규칙을 확인한 기록이 없다',
          probes: ['다른 업무에서도 AI 결과를 확인하는 자기만의 기준이 있나요?'],
          rubric: rubric('구체적 확인 기준(합계 대조·표본 검산)을 갖고 있고 다른 업무에도 적용한다', '이번에는 확인했지만 기준이 막연하다', 'AI 결과를 확인할 필요를 느끼지 못했다'),
        },
      ],
    },
  };
}

const rpc: Record<string, RpcHandler> = {
  get_server_time: () => new Date().toISOString(),
  get_exam_questions_for_session: (_a, db) => db.exam_questions
    .map(eq => ({ ...db.questions.find(q => q.id === eq.question_id), exam_id: eq.exam_id, order_num: eq.order_num, correct_answer: null })),
  get_exam_question_tools: (_a, db) => db.questions.map(q => ({ question_id: q.id, tool_req: q.tool_req })),
  get_question_fixtures: (_a, db) => db.question_fixtures,
  get_my_exam_invitation: () => [],
  get_user_emails: (_a, db) => db.profiles.map(p => ({ id: p.id, user_id: p.id, email: `${p.id}@demo.ai-hrd.com` })),
  org_seat_balance: () => 32,
  is_platform_admin: () => false,
};

/** AI 작업 공간(exam-agent) 흉내 — 대화만 실제 체험 엔드포인트(demo-chat, 3턴 제한)를 부른다 */
function agentEmulator(realInvoke: (name: string, o: any) => Promise<any>): FnHandler {
  const W = '/home/user/work';
  const files = [{ path: `${W}/orders_2026Q2.csv`, name: 'orders_2026Q2.csv', bytes: 24576, isDir: false, task_material: true }];
  const submitted = new Set<string>();
  const history: { role: 'user' | 'assistant'; content: string }[] = [];
  const enc = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const bodyOf = (path: string) => (path.endsWith('orders_2026Q2.csv') ? TASK_CSV : OUTPUTS[path.split('/').pop() ?? ''] ?? '');
  return async (body) => {
    switch (body.action) {
      case 'start': return { agent_id: 'demo-agent', task_files: 1 };
      case 'files': return { files };
      case 'submitted': return { paths: [...submitted] };
      case 'submit': if (files.find(f => f.path === body.path)?.task_material) throw new Error('과제 자료는 그대로 제출할 수 없습니다.'); submitted.add(body.path); return { ok: true };
      case 'unsubmit': submitted.delete(body.path); return { ok: true };
      case 'preview':
      case 'download': return { ok: true, name: String(body.path).split('/').pop(), content_base64: enc(bodyOf(body.path)) };
      case 'upload': throw new Error('체험 화면에서는 파일을 올릴 수 없습니다.');
      case 'chat': {
        history.push({ role: 'user', content: String(body.message ?? '') });
        const { data, error } = await realInvoke('demo-chat', { body: { messages: history } });
        const reply = (data as any)?.reply;
        if (error || !reply) { history.pop(); throw new Error((data as any)?.error || '체험 대화는 3번까지입니다. 실제 응시에서는 제한 없이 대화합니다.'); }
        history.push({ role: 'assistant', content: reply });
        if (files.length === 1) Object.keys(OUTPUTS).forEach(n => files.push({ path: `${W}/${n}`, name: n, bytes: new TextEncoder().encode(OUTPUTS[n]).length, isDir: false } as any));
        return { reply, files, turns_left: (data as any)?.turnsLeft };
      }
      default: throw new Error('체험 화면에서는 실행되지 않는 기능입니다.');
    }
  };
}

export function demoBackend(mode: 'applicant' | 'admin', realInvoke: (name: string, o: any) => Promise<any>) {
  const user = mode === 'applicant' ? APPLICANT_USER : ADMIN_USER;
  return {
    tables: seedTables(mode),
    user: { id: user.id, email: user.email },
    rpc,
    functions: {
      'exam-agent': agentEmulator(realInvoke),
      'ai-grade': () => { throw new Error('체험 화면에서는 AI 채점을 실행하지 않습니다. 채점 결과는 예시 데이터입니다.'); },
      // 심화 분석 — 실제로는 AI 가 20~40초 걸려 만든다. 체험은 예시를 잠깐 뒤에 돌려준다
      'report-insights': async (body: any, db: Tables) => {
        await new Promise(r => setTimeout(r, 1200));
        const idx = Number(String(body.session_id).replace(/\D/g, '')) || 0;
        const payload = demoInsights(idx);
        const created_at = new Date().toISOString();
        db.report_insights = [...db.report_insights.filter(r => r.session_id !== body.session_id), { id: `dri-new-${idx}`, org_id: ORG_ID, session_id: body.session_id, payload, created_at }];
        return { insights: payload, created_at, cached: false };
      },
    } as Record<string, FnHandler>,
  };
}
