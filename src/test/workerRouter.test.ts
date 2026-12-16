import { describe, it, expect } from 'vitest';
// @ts-expect-error — 순수 JS 모듈(워커). 타입 선언 없이 그대로 불러 시험한다.
import { route, robotsFor } from '../../worker/router.js';

describe('워커 주소 처리', () => {
  it('대표 도메인 루트는 소개 페이지 본문을 바로 준다(자바스크립트 이동 없음)', () => {
    expect(route('https://ai-hrd.com/')).toEqual({ kind: 'asset', path: '/landing' });
  });
  it('예전 /landing 주소는 루트로 영구 이동', () => {
    expect(route('https://ai-hrd.com/landing')).toEqual({ kind: 'redirect', location: 'https://ai-hrd.com/' });
    expect(route('https://ai-hrd.com/landing.html?x=1')).toEqual({ kind: 'redirect', location: 'https://ai-hrd.com/?x=1' });
  });
  it('www 는 대표 도메인으로', () => {
    expect(route('https://www.ai-hrd.com/terms.html')).toEqual({ kind: 'redirect', location: 'https://ai-hrd.com/terms.html' });
  });
  it('앱 도메인 루트는 그대로 앱', () => {
    expect(route('https://app.ai-hrd.com/')).toEqual({ kind: 'pass' });
  });
  it('robots: 대표 도메인 허용+사이트맵, 앱은 로그인 화면 차단, 미리보기는 전부 차단', () => {
    expect(robotsFor('ai-hrd.com')).toContain('Sitemap: https://ai-hrd.com/sitemap.xml');
    expect(robotsFor('app.ai-hrd.com')).toContain('Disallow: /admin');
    expect(robotsFor('app.ai-hrd.com')).toContain('Allow: /demo');
    expect(robotsFor('x-hrd-aicapa-saas.sjshin.workers.dev')).toBe('User-agent: *\nDisallow: /\n');
    expect(route('https://x.workers.dev/robots.txt').kind).toBe('robots');
  });
});
