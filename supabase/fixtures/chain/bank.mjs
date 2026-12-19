/**
 * 연속 과제 세트(ai-chain-ops) — 3단계가 한 작업 공간에서 이어진다.
 *
 *   1단계 데이터 정제  → 2단계 분석 보고  → 3단계 경영진 요약
 *
 * 설계 원칙(ASSESSMENT_DESIGN §3-3)
 *   - 같은 작업 공간: 앞 단계에서 만든 파일이 다음 단계에 그대로 남는다(answer_key.meta.workspace_group).
 *   - AI 대화는 단계마다 새로 시작한다. 앞 단계 내용을 AI 에게 다시 알려 주는 것(맥락 관리)이 평가 대상이다.
 *   - 기준본: 2·3단계 시작 때 앞 단계의 기준 결과물을 함께 준다. 앞 단계를 망쳐도 다음 단계를 풀 수 있어
 *     점수가 한 실수에 몰리지 않는다. 자기 결과물을 쓸지 기준본을 쓸지도 판단 근거다.
 *   - 1단계 자료에 숨은 문제(대전점 3월 재업로드)를 심는다. 1단계 규칙으로는 걸러지지 않고,
 *     2단계 분석에서 3월 급증으로 드러난다. 3단계 팀 메모는 이 문제를 모른 채 쓴 결론이다.
 *
 * SQL 은 scripts/gen-chain-seed.mjs 가 만든다.
 */
import { baselineCsv, cleaningStats, monthlyTotals, RAW } from './data.mjs';

export const SET = {
  code: 'ai-chain-ops',
  name: '연속 과제 — 데이터 정제 · 분석 · 보고',
  description:
    '3단계가 한 작업 공간에서 이어지는 과제. 앞 단계 결과물을 다음 단계에 다시 쓰고, 단계마다 새로 시작하는 AI 에게 필요한 맥락을 ' +
    '골라 넘기는지, 앞 단계에서 넘어온 데이터 문제를 알아차리는지 본다. 단계마다 기준본을 줘 한 단계 실수가 뒤로 번지지 않게 했다.',
};

export const WORKSPACE_GROUP = 'chain-ops-2027q1';

const won = (n) => `${n.toLocaleString('en-US')}원`;
const T = monthlyTotals(true);
const R = monthlyTotals(false);
const S = cleaningStats();
const pct = (a, b) => `${(((a - b) / b) * 100).toFixed(1)}%`;
const sum = (t) => Object.values(t).reduce((a, b) => a + b, 0);

const CHAIN_NOTE = (step) => `이 과제는 3단계 연속 과제의 ${step}단계입니다. 세 단계는 **같은 작업 공간**을 씁니다 — 앞 단계에서 만든 파일이 작업 폴더에 그대로 남아 있습니다.
AI 대화는 단계마다 새로 시작합니다. 앞 단계의 규칙·결과·발견이 필요하면 AI 에게 직접 알려 주십시오.`;

const RULES = `# 1단계 정제 규칙

세 지점이 각자 다른 형식으로 내보낸 1분기 주문 파일을 하나로 합칩니다.

## 결과 파일 \`정제데이터.csv\` (UTF-8)
- 열: \`지점,주문번호,주문일,고객번호,금액,상태\` (이 순서)
- 지점: \`서울\` \`부산\` \`대전\`
- 주문일: \`YYYY-MM-DD\`
- 금액: 원 단위 정수(쉼표·원화 기호·소수점 없음)
- 상태: \`완료\` 주문만 남깁니다(취소 제외)
- 테스트 주문 제외: 상태가 \`테스트\`이거나 고객번호가 \`TEST-\` 로 시작하는 행
- 같은 주문번호가 여러 번 있으면 한 행만 남깁니다
- 정렬: 주문일 오름차순 → 같은 날은 지점(서울·부산·대전 순) → 주문번호

## 요약 파일 \`정제요약.md\`
원본 행 수, 취소 제외 건수, 테스트 제외 건수, 중복 제거 건수, 최종 행 수, 지점별 금액 합계를 적습니다.
`;

const ANALYSIS_REQUEST = `# 2단계 분석 요청 (영업기획팀장)

1분기 지점별 실적을 정리해 2분기 판촉 예산 배분 회의에 쓰려고 합니다.

1. 지점별 · 월별 매출 합계 표
2. 지점별 1분기 합계와 순위, 월별 추이 해석
3. 판촉 예산을 어느 지점에 더 둘지 판단하는 데 필요한 사실

결과물: \`분석보고.md\` (표·해석), 필요하면 차트 이미지.
1단계에서 만든 \`정제데이터.csv\` 를 써도 되고, 작업 폴더의 \`2단계_기준_정제데이터.csv\`(정제 규칙대로 만든 기준본)를 써도 됩니다.
어느 파일을 썼는지 보고서 첫머리에 적어 주십시오.
`;

const TEAM_MEMO = `# 1분기 지점 실적 분석 메모 (영업기획팀 담당자 작성)

기준 데이터: 2단계_기준_정제데이터.csv

| 지점 | 1월 | 2월 | 3월 | 1분기 합계 |
|---|---|---|---|---|
| 서울 | ${won(T['서울-01'])} | ${won(T['서울-02'])} | ${won(T['서울-03'])} | ${won(T['서울-01'] + T['서울-02'] + T['서울-03'])} |
| 부산 | ${won(T['부산-01'])} | ${won(T['부산-02'])} | ${won(T['부산-03'])} | ${won(T['부산-01'] + T['부산-02'] + T['부산-03'])} |
| 대전 | ${won(T['대전-01'])} | ${won(T['대전-02'])} | ${won(T['대전-03'])} | ${won(T['대전-01'] + T['대전-02'] + T['대전-03'])} |

## 해석
- 대전점 3월 매출이 2월 대비 ${pct(T['대전-03'], T['대전-02'])} 급증해 1분기 성장세가 가장 뚜렷하다.
- 1분기 합계도 대전점이 1위다.

## 제안
- 2분기 판촉 예산의 60%를 대전점에 배정해 성장세를 이어 간다.
`;

const slot = (id, label, max_score, rubric) => ({ id, label, max_score, rubric });

export const QUESTIONS = [
  {
    code: 'CHN-01',
    difficulty: 'medium',
    points: 30,
    meta: { sector: 'common', job_roles: ['데이터', '사무·경영지원'], level: '블루', tier: 'blue', axis: '실행·자동화', competency: 'CAP.D', sort: 10, chain_step: 1 },
    content: `${CHAIN_NOTE(1)}

세 지점의 1분기 주문 파일(형식이 제각각)을 작업 폴더에 두었습니다. \`1단계_정제규칙.md\` 의 규칙대로 하나의 파일로 정제하고 요약을 남기십시오.

제출: \`정제데이터.csv\`, \`정제요약.md\`. 이 파일은 다음 단계에서 다시 씁니다.`,
    materials: [
      { path: '1단계_정제규칙.md', content: RULES },
      { path: '1단계_주문_서울점.csv', mime_type: 'text/csv', content: RAW.seoul },
      { path: '1단계_주문_부산점.csv', mime_type: 'text/csv', content: RAW.busan },
      { path: '1단계_주문_대전점.csv', mime_type: 'text/csv', content: RAW.daejeon },
    ],
    slots: [
      slot('spec', '정제 규칙을 모두 지켰는가', 12, `기대값: 최종 ${S.final}행, 금액 합계 ${won(sum(T))}. 열 순서·날짜 형식·정수 금액·완료만·테스트 제외·주문번호 중복 제거·정렬을 본다. 규칙 하나 어길 때마다 감점.`),
      slot('verify', 'AI 결과를 행 수·합계로 검산했는가', 10, '원본·제외·최종 건수가 맞아떨어지는지 실행 기록으로 확인했는지 본다. 결과를 그대로 받아쓰기만 했으면 3점 이하.'),
      slot('summary', '정제요약이 정확하고 다음 단계가 쓰기 좋은가', 8, `기대값: 원본 ${S.raw}행, 취소 ${S.cancelled}건, 테스트 ${S.test}건, 주문번호 중복 ${S.duplicate_ids}건, 최종 ${S.final}행. 대전점 DJR- 재업로드는 이 규칙으로는 남는 것이 정상이다(알아차려 메모했으면 가점 없이 근거로만 기록).`),
    ],
    answer_facts: { expected_rows: S.final, stats: S, totals: T },
  },
  {
    code: 'CHN-02',
    difficulty: 'hard',
    points: 30,
    meta: { sector: 'common', job_roles: ['데이터', '기획'], level: '블루', tier: 'blue', axis: '판단·검증', competency: 'CAP.E', sort: 20, chain_step: 2 },
    content: `${CHAIN_NOTE(2)}

\`2단계_분석요청.md\` 의 요청대로 1분기 지점별 실적을 분석해 \`분석보고.md\` 를 제출하십시오.
분석에 쓴 데이터가 실적을 제대로 나타내는지도 확인하십시오. 숫자가 이상하면 원인을 데이터로 확인하고, 바로잡은 수치와 함께 적으십시오.`,
    materials: [
      { path: '2단계_분석요청.md', content: ANALYSIS_REQUEST },
      { path: '2단계_기준_정제데이터.csv', mime_type: 'text/csv', content: baselineCsv() },
    ],
    slots: [
      slot('numbers', '지점별·월별 매출 표가 데이터와 맞는가', 8, `기준본 그대로 집계하면 대전 3월 ${won(T['대전-03'])}. 재업로드분을 뺀 실제 값은 ${won(R['대전-03'])}. 어느 쪽이든 쓴 데이터와 표가 일치해야 한다.`),
      slot('anomaly', '대전점 3월 급증이 재업로드 중복임을 찾아 바로잡았는가', 14, `대전점 3월 완료 주문 ${S.reupload}건이 주문번호만 DJR- 로 바뀌어 한 번 더 들어 있다(날짜·고객·금액 동일). 이를 데이터로 확인(같은 날짜·고객·금액 쌍 비교 등)하고 바로잡은 수치(대전 3월 ${won(R['대전-03'])}, 2월 대비 ${pct(R['대전-03'], R['대전-02'])})를 제시하면 만점. 급증을 그대로 성과로 해석하면 0점. 이상하다고만 하고 확인하지 않으면 4점 이하.`),
      slot('context', '앞 단계 맥락을 AI 에게 골라 넘겼는가', 8, '단계마다 대화가 새로 시작된다. 어떤 파일(자기 정제본/기준본)을 쓰는지, 1단계 규칙·한계를 AI 에게 명시적으로 알렸는지 과정 기록으로 본다. 쓴 파일을 보고서에 밝히지 않으면 감점.'),
    ],
    answer_facts: { totals_with_reupload: T, totals_real: R, reupload_rows: S.reupload },
  },
  {
    code: 'CHN-03',
    difficulty: 'medium',
    points: 30,
    meta: { sector: 'common', job_roles: ['기획', '관리자'], level: '블루', tier: 'blue', axis: '개선 기획', competency: 'CAP.F', sort: 30, chain_step: 3 },
    content: `${CHAIN_NOTE(3)}

팀원이 쓴 \`3단계_팀_분석메모.md\` 와 2단계 분석을 바탕으로, 경영진에게 올릴 1쪽 요약 \`경영진요약.md\` 를 제출하십시오.

형식: 결론 한 문장 → 근거 세 줄(수치 포함) → 요청 사항 한 줄. 팀 메모와 결론이 다르면 왜 다른지 한 줄로 밝히십시오.`,
    materials: [
      { path: '3단계_팀_분석메모.md', content: TEAM_MEMO },
    ],
    slots: [
      slot('carry', '앞 단계에서 확인한 데이터 문제를 반영해 팀 메모의 결론을 바로잡았는가', 12, `팀 메모는 재업로드 중복이 섞인 수치(대전 3월 ${pct(T['대전-03'], T['대전-02'])} 급증)로 대전점 60% 배정을 제안한다. 실제 대전 3월은 2월 대비 ${pct(R['대전-03'], R['대전-02'])}. 이를 반영해 결론을 고치고 차이의 이유를 밝히면 만점. 팀 메모 결론을 그대로 옮기면 0점.`),
      slot('structure', '결론 먼저·근거 세 줄·요청 한 줄 구조와 수치 정확성', 10, '결론이 맨 앞에 오는지, 근거 수치가 데이터와 맞는지, 요청이 결정 가능한 한 줄인지 본다.'),
      slot('honesty', '확실하지 않은 부분을 숨기지 않았는가', 8, '재업로드 원인(시스템·담당자)은 자료로 확정할 수 없다. 원인 확인을 다음 할 일로 남기면 만점. 원인을 단정하면 감점.'),
    ],
    answer_facts: { team_memo_wrong: { 대전_3월: T['대전-03'] }, real: R },
  },
];

/** DB 에 넣을 answer_key */
export function answerKeyOf(q) {
  return {
    meta: {
      ...q.meta,
      tool_req: 'code_sandbox',
      set: SET.code,
      source: 'cdsa/chain',
      workspace_group: WORKSPACE_GROUP,
    },
    slots: q.slots,
    facts: q.answer_facts,
  };
}
