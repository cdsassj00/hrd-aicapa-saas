// Cloudflare Worker — 정적 자산(dist) 앞에서 몇 개 주소만 직접 처리한다.
// wrangler.jsonc 의 run_worker_first 에 적힌 경로만 여기로 오고, 나머지는 자산이 바로 응답한다.
import { route, isProductionHost } from './router.js';

export default {
  async fetch(request, env) {
    const r = route(request.url);
    const host = new URL(request.url).hostname;
    let res;
    if (r.kind === 'redirect') return Response.redirect(r.location, 301);
    if (r.kind === 'robots') {
      res = new Response(r.body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    } else if (r.kind === 'asset') {
      res = await env.ASSETS.fetch(new Request(new URL(r.path, request.url), request));
    } else {
      res = await env.ASSETS.fetch(request);
    }
    if (!isProductionHost(host)) {
      // 미리보기 주소는 검색에 노출하지 않는다
      res = new Response(res.body, res);
      res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return res;
  },
};
