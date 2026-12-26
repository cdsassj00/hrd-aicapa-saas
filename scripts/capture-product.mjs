// 제품 화면 촬영 — 구현된 화면을 개인정보 없는 체험(/demo) 데이터로 찍는다. 시안이나 합성 화면은 쓰지 않는다.
//
//   npm run dev                                         # 또는 BASE 에 미리보기·운영 주소
//   node scripts/capture-product.mjs captures           # 3840×2160 PNG 와 manifest.json
//   node scripts/capture-product.mjs --preview          # 랜딩 제품 미리보기 그림(public/preview/*.webp) 갱신
//   ONLY=report,traps node scripts/capture-product.mjs captures
//
// AI 대화 장면의 답변은 아래 REPLY 로 고정한다(체험 AI 를 부르면 비용이 들고 찍을 때마다 달라진다).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const BASE = (process.env.BASE || 'http://localhost:8080').replace(/\/$/, '');
const LANDING = process.env.LANDING || '/landing.html';
const args = process.argv.slice(2);

const ASK = '완료된 주문만 집계해 줘. 먼저 어떤 항목을 확인해야 할까?';
const REPLY = '주문 상태와 결제 금액부터 확인했습니다.\n\n- 전체 **320행** 중 완료 주문만 남겼습니다.\n- 통화기호와 쉼표를 지우고 숫자로 바꿨습니다.\n\n| 확인 항목 | 처리 |\n|---|---|\n| 결측 금액 | 제외 |\n| 취소 주문 | 제외 |\n\n카테고리별 합계는 원본과 한 번 더 대조해 주세요.';

const button = (p, name) => p.getByRole('button', { name }).first();
const q = (n) => (p) => p.locator(`button[aria-label^="문항 ${n} "]`).click();
const agent = async (p) => { await q(4)(p); await button(p, '작업 공간 열기').click(); await p.getByPlaceholder(/AI에게/).waitFor(); };
const chat = async (p) => {
  await agent(p);
  await p.getByPlaceholder(/AI에게/).fill(ASK);
  await button(p, '보내기').click();
  await p.getByText('카테고리별 합계는').waitFor();
};
// 좁은 창에서는 작업 폴더 목록이 자리를 차지한다 — 접어서 질문과 답이 함께 보이게 한다
const talk = async (p) => {
  await chat(p);
  await button(p, /^작업 폴더 \(/).click();
  await p.getByText(ASK).evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }));
};
const submit = async (p) => {
  await chat(p);
  const box = p.getByRole('checkbox', { name: 'summary.md 제출' });
  await box.click();
  await p.getByText('제출됨').waitFor();
  await box.scrollIntoViewIfNeeded();
};
const slide = (n) => async (p) => { for (let i = 1; i < n; i++) await button(p, '다음 문구').click(); await p.waitForTimeout(1500); };
const at = (selector, block = 'start') => async (p) => { await p.locator(selector).first().evaluate((e, b) => e.scrollIntoView({ block: b, behavior: 'instant' }), block); };
const preview = (n) => async (p) => { if (n !== '응시 화면') await p.locator('.tabs').getByRole('button', { name: n }).click(); await at('#product')(p); await p.waitForFunction(() => !document.querySelector('.work iframe') || document.querySelector('#loading').hidden); };

/** 데모에 없어서 찍지 못하는 장면 — 합성하지 않고 목록에 남긴다 */
const MISSING = [
  '틀린 숫자 문항을 응시자가 푸는 화면(초안·통계표 대조, AI에게 확인을 시키는 대화) — 체험 응시에는 이 문항이 없다',
  '응시자가 고친 최종 안내문 파일 — 체험 데이터에 지적과 수정 내용만 있고 파일은 없다',
  '감독 화면의 실제 얼굴·화면 공유 영상, 녹화 재생 — 체험은 카메라를 켜지 않는다',
  'AI 채점이 돌아가는 중간 화면 — 체험은 AI 채점을 실행하지 않는다',
];

/** [파일, 화면, 여는 주소, 상태를 만드는 순서(글), 실행] — 주소의 embed=1 은 위쪽 체험 띠만 숨긴다 */
const SCENES = [
  ['landing-1', '랜딩 첫 화면 — 문구 1', LANDING, '열기만 함', slide(1)],
  ['landing-2', '랜딩 첫 화면 — 문구 2', LANDING, '[다음 문구] 1번', slide(2)],
  ['landing-3', '랜딩 첫 화면 — 문구 3', LANDING, '[다음 문구] 2번', slide(3)],
  ['landing-4', '랜딩 첫 화면 — 문구 4', LANDING, '[다음 문구] 3번', slide(4)],
  ['landing-product', '랜딩 제품 미리보기', LANDING, '제품 미리보기로 이동', preview('응시 화면')],
  ['exam-choice', '응시 — 객관식 문항', '/demo?embed=1', '열기만 함', null],
  ['exam-task', '응시 — 작업형 문항, 작업 공간 열기 전', '/demo?embed=1', '문항 4', q(4)],
  ['chat-before', 'AI 작업 공간 — 대화 전', '/demo?embed=1', '문항 4 → [작업 공간 열기]', agent],
  ['chat-after', 'AI 작업 공간 — 대화 후(결과 파일 생김)', '/demo?embed=1', `위 상태에서 "${ASK}" 보내기 → [작업 폴더] 접기`, talk],
  ['chat-float', 'AI 작업 공간 — 창으로 띄움', '/demo?embed=1', '대화 후 [창으로 띄우기]', async (p) => { await chat(p); await button(p, '창으로 띄우기').click(); }],
  ['chat-full', 'AI 작업 공간 — 크게 펼침', '/demo?embed=1', '대화 후 [크게 펼치기]', async (p) => { await chat(p); await button(p, '크게 펼치기').click(); }],
  ['exam-submit', '응시 — 제출할 결과물 고르기', '/demo?embed=1', '대화 후 summary.md 체크', submit],
  ['admin', '운영 대시보드', '/demo/admin?embed=1', '열기만 함', null],
  ['question-bank', '문제은행', '/demo/admin/questions?embed=1', '열기만 함', null],
  ['grading', '채점 관리', '/demo/admin/grading?embed=1', '열기만 함', null],
  ['wrong-line-report', '틀린 숫자 찾기 — 리포트의 함정 발견 표(AI 초안의 92% → 통계표 78.4%)', '/demo/admin/report/ds12?embed=1', '함정 발견 표로 이동', at('h2:has-text("함정 발견")')],
  ['report', '역량 리포트 — 점수와 역량 프로필', '/demo/admin/report/ds12?embed=1', '열기만 함(비판적 검증 선택됨)', null],
  ['report-judgments', '역량 리포트 — 과정 관찰 판정', '/demo/admin/report/ds12?embed=1', '과정 관찰 판정으로 이동', at('[data-testid="report-judgments"]', 'center')],
  ['report-interview', '역량 리포트 — 면접 가이드', '/demo/admin/report/ds12?embed=1', '[면접 가이드 보기]', at('#interview-guide')],
  ['stats', '통계', '/demo/admin/stats?embed=1', '열기만 함', null],
];

const open = async (browser, viewport, deviceScaleFactor = 2) => {
  const context = await browser.newContext({ viewport, deviceScaleFactor, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  context.setDefaultTimeout(15000);
  const page = await context.newPage();
  await page.route('**/functions/v1/demo-chat', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    body: r.request().method() === 'OPTIONS' ? '' : JSON.stringify({ reply: REPLY, turnsLeft: 2 }),
  }));
  return page;
};
const settled = async (page, address) => {
  await page.goto(BASE + address, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  if (address.startsWith('/demo')) await page.locator('.demo-shell').locator('h1:visible, h2:visible, button[aria-label^="문항 1 "]').first().waitFor();
  await page.waitForTimeout(900);
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined }); // 이미 깔린 크롬을 쓸 때 CHROMIUM=경로
let failed = 0;
if (args.includes('--preview')) {
  const out = path.resolve('public/preview');
  for (const [name, address] of [['exam', '/demo?embed=1&open=agent'], ['admin', '/demo/admin?embed=1'], ['report', '/demo/admin/report/ds12?embed=1']]) {
    const page = await open(browser, { width: 1280, height: 790 });
    await settled(page, address);
    if (name === 'exam') { await page.getByPlaceholder(/AI에게/).waitFor(); await page.waitForTimeout(500); }
    const png = (await page.screenshot()).toString('base64');
    const webp = await page.evaluate(async (data) => {
      const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      canvas.getContext('2d').drawImage(img, 0, 0);
      return canvas.toDataURL('image/webp', 0.82).split(',')[1];
    }, png);
    fs.writeFileSync(path.join(out, `${name}.webp`), Buffer.from(webp, 'base64'));
    console.log('✓', name);
    await page.context().close();
  }
} else {
  const out = path.resolve(args[0] || 'captures');
  fs.mkdirSync(out, { recursive: true });
  const only = process.env.ONLY?.split(',');
  const git = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8' }).trim(); } catch { return null; } };
  const jobs = SCENES.map((s, i) => [String(i + 1).padStart(2, '0'), ...s]).filter(([, name]) => !only || only.includes(name));
  const done = [];
  const work = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [no, name, title, address, state, run] = job;
      const page = await open(browser, { width: 1440, height: 810 }, 8 / 3);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await settled(page, address);
        if (run) await run(page);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(700);
        const file = `${no}_${name}.png`;
        await page.screenshot({ path: path.join(out, file) });
        if (errors.length) throw new Error(errors.join(' / '));
        done.push({ file, title, path: address, state, pixels: '3840x2160' });
        console.log('✓', file);
      } catch (e) { failed += 1; console.log('✗', name, e.message.split('\n')[0]); }
      await page.context().close();
    }
  };
  await Promise.all([work(), work(), work()]);
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({
    commit: git('rev-parse', 'HEAD'), uncommitted: Boolean(git('status', '--porcelain')), branch: git('branch', '--show-current'),
    base: BASE, capturedAt: new Date().toISOString(), viewport: '1440x810 @2.667x', data: '체험(/demo) 예시 데이터 — 실제 응시자·고객 정보 없음',
    chatReply: '고정 문구(실제 AI 호출 아님)', missing: MISSING, scenes: done.sort((a, b) => a.file.localeCompare(b.file)),
  }, null, 2));
}
await browser.close();
process.exit(failed ? 1 : 0);
