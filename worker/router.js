// 요청 → 처리 방법 결정(순수 함수, 테스트 가능). worker/index.js 가 이 결과대로 응답한다.
//
// 왜 필요한가: 마케팅 도메인(ai-hrd.com) 루트가 예전엔 빈 앱 화면(index.html)을 받은 뒤
// 자바스크립트로 /landing 으로 넘어갔다. 네이버 검색로봇처럼 자바스크립트를 실행하지 않는
// 로봇은 내용 없는 빈 화면만 보게 된다. 이제 루트에서 소개 페이지 본문을 바로 내준다.
export const APEX = 'ai-hrd.com';
export const APP = 'app.ai-hrd.com';

const PRODUCTION = new Set([APEX, 'www.' + APEX, APP]);

/** 운영 도메인이 아니면(미리보기 *.workers.dev 등) 검색에 노출하지 않는다 */
export const isProductionHost = (host) => PRODUCTION.has(host);

export function robotsFor(host) {
  if (!isProductionHost(host)) return 'User-agent: *\nDisallow: /\n';
  if (host === APP) {
    // 앱 도메인: 로그인 뒤 화면은 색인하지 않는다. 공개 체험(/demo)만 허용.
    return [
      'User-agent: *',
      'Allow: /demo',
      'Disallow: /admin', 'Disallow: /applicant', 'Disallow: /platform', 'Disallow: /onboarding',
      'Disallow: /exam', 'Disallow: /login', 'Disallow: /invite',
      '',
      `Sitemap: https://${APEX}/sitemap.xml`, '',
    ].join('\n');
  }
  return ['User-agent: *', 'Allow: /', '', `Sitemap: https://${APEX}/sitemap.xml`, ''].join('\n');
}

/**
 * @returns {{kind:'redirect', location:string} | {kind:'asset', path:string} | {kind:'robots', body:string} | {kind:'pass'}}
 */
export function route(urlString) {
  const url = new URL(urlString);
  const host = url.hostname;
  const path = url.pathname;

  if (path === '/robots.txt') return { kind: 'robots', body: robotsFor(host) };

  // www → 대표 도메인 하나로 모은다(검색 점수가 둘로 나뉘지 않게)
  if (host === 'www.' + APEX) return { kind: 'redirect', location: `https://${APEX}${path}${url.search}` };

  if (host === APEX) {
    if (path === '/' || path === '') return { kind: 'asset', path: '/landing' };
    // 예전 주소 /landing, /landing.html 은 대표 주소(/)로 영구 이동
    if (path === '/landing' || path === '/landing.html') return { kind: 'redirect', location: `https://${APEX}/${url.search}` };
  }
  return { kind: 'pass' };
}
