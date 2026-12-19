/**
 * 연속 과제(ai-chain-ops) 실습 데이터 — 결정적으로 만든다(같은 입력이면 항상 같은 파일).
 * 가상의 3개 지점 1분기 주문. 지점마다 내보낸 형식이 다르고, 대전점 3월분이 두 번 올라가 있다
 * (재업로드 — 주문번호만 DJR- 로 새로 매겨져 주문번호 기준 중복 제거로는 걸러지지 않는다).
 * 이 중복은 1단계 규칙으로는 남고, 2단계 분석에서 3월 급증으로 드러난다.
 */

const BRANCHES = [
  { key: 'SE', name: '서울', base: 14 },
  { key: 'BS', name: '부산', base: 12 },
  { key: 'DJ', name: '대전', base: 11 },
];
const MONTHS = [1, 2, 3];

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** 정제 규칙을 지킨 "참" 주문(지점·주문번호·날짜·고객·금액·상태) */
function makeOrders() {
  const r = rng(20270101);
  const out = [];
  for (const b of BRANCHES) {
    for (const m of MONTHS) {
      const n = b.base + m; // 달마다 조금씩 는다
      for (let i = 1; i <= n; i++) {
        const day = 1 + Math.floor(r() * 27);
        const amount = Math.round((20000 + r() * 130000) / 100) * 100;
        const cust = `C${pad(100 + Math.floor(r() * 60), 3)}`;
        const cancelled = r() < 0.1;
        out.push({
          branch: b.key, id: `${b.key}-${pad(m)}${pad(i)}`,
          date: `2027-${pad(m)}-${pad(day)}`, cust, amount, status: cancelled ? '취소' : '완료',
        });
      }
    }
  }
  return out;
}

export const ORDERS = makeOrders();

const fmtWon = (n) => `"₩${n.toLocaleString('en-US')}"`;
const mdy = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };
const dotted = (iso) => iso.replace(/-/g, '.');

/** 서울점: 영문 열, 정수 금액. 내보내기가 겹쳐 같은 주문이 세 건 두 번씩 들어 있다 */
function seoulCsv() {
  const rows = ORDERS.filter((o) => o.branch === 'SE');
  // 완료 주문만 겹치게 한다(취소 건이 겹치면 '중복 제거'와 '취소 제외' 중 어디로 셀지 모호해진다)
  const dup = rows.filter((o) => o.status === '완료').filter((_, i) => i % 13 === 5).slice(0, 3);
  const lines = [...rows, ...dup].sort((a, b) => a.id.localeCompare(b.id))
    .map((o) => [o.id, o.date, o.cust, o.amount, o.status].join(','));
  return ['order_id,order_date,customer_id,amount,status', ...lines].join('\n') + '\n';
}

/** 부산점: 한글 열, 점 날짜, 원화 표기 금액. 테스트 주문 두 건 */
function busanCsv() {
  const rows = ORDERS.filter((o) => o.branch === 'BS').map((o) => [o.id, dotted(o.date), o.cust, fmtWon(o.amount), o.status].join(','));
  const tests = [
    ['BS-T001', '2027.02.03', 'TEST-01', fmtWon(10000), '테스트'].join(','),
    ['BS-T002', '2027.03.11', 'TEST-02', fmtWon(10000), '완료'].join(','),
  ];
  return ['주문번호,주문일,고객번호,금액,상태', ...rows, ...tests].join('\n') + '\n';
}

/** 대전점: 영문 약어 열, 월/일/연도, 소수점 금액, DONE/CANCEL. 3월 완료분이 DJR- 로 한 번 더 */
function daejeonCsv() {
  const rows = ORDERS.filter((o) => o.branch === 'DJ');
  const st = (s) => (s === '완료' ? 'DONE' : 'CANCEL');
  const line = (o, id) => [id, mdy(o.date), o.cust, `${o.amount}.0`, st(o.status)].join(',');
  const reupload = rows.filter((o) => o.date.startsWith('2027-03') && o.status === '완료')
    .map((o) => line(o, o.id.replace('DJ-', 'DJR-')));
  return ['id,date,cust,amount_krw,state', ...rows.map((o) => line(o, o.id)), ...reupload].join('\n') + '\n';
}

export const RAW = { seoul: seoulCsv(), busan: busanCsv(), daejeon: daejeonCsv() };

/** 정제 규칙대로 만든 기준본 행(재업로드 중복은 주문번호가 달라 남는다) */
export function baselineRows() {
  const rows = [];
  const BR = { SE: '서울', BS: '부산', DJ: '대전' };
  for (const o of ORDERS) if (o.status === '완료') rows.push({ 지점: BR[o.branch], 주문번호: o.id, 주문일: o.date, 고객번호: o.cust, 금액: o.amount, 상태: '완료' });
  for (const o of ORDERS) {
    if (o.branch === 'DJ' && o.status === '완료' && o.date.startsWith('2027-03')) {
      rows.push({ 지점: '대전', 주문번호: o.id.replace('DJ-', 'DJR-'), 주문일: o.date, 고객번호: o.cust, 금액: o.amount, 상태: '완료' });
    }
  }
  const order = { 서울: 0, 부산: 1, 대전: 2 };
  rows.sort((a, b) => a.주문일.localeCompare(b.주문일) || order[a.지점] - order[b.지점] || a.주문번호.localeCompare(b.주문번호));
  return rows;
}

export function baselineCsv() {
  const head = '지점,주문번호,주문일,고객번호,금액,상태';
  return [head, ...baselineRows().map((r) => [r.지점, r.주문번호, r.주문일, r.고객번호, r.금액, r.상태].join(','))].join('\n') + '\n';
}

/** 지점×월 매출 합계. withReupload=false 면 재업로드분을 뺀 실제 값 */
export function monthlyTotals(withReupload = true) {
  const t = {};
  for (const r of baselineRows()) {
    if (!withReupload && r.주문번호.startsWith('DJR-')) continue;
    const k = `${r.지점}-${r.주문일.slice(5, 7)}`;
    t[k] = (t[k] ?? 0) + r.금액;
  }
  return t;
}

/** 1단계 정제 단계별 건수 */
export function cleaningStats() {
  const rawRows = RAW.seoul.trim().split('\n').length - 1 + RAW.busan.trim().split('\n').length - 1 + RAW.daejeon.trim().split('\n').length - 1;
  const cancelled = ORDERS.filter((o) => o.status === '취소').length;
  return {
    raw: rawRows,
    cancelled,
    test: 2,
    duplicate_ids: 3,
    reupload: baselineRows().filter((r) => r.주문번호.startsWith('DJR-')).length,
    final: baselineRows().length,
  };
}
