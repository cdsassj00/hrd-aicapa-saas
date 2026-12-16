// 공개 체험(/demo) 전용 가짜 백엔드 — 메모리 안의 표(table) 몇 개로 Supabase 클라이언트 흉내를 낸다.
//
// 왜: 체험 화면이 실제 화면과 따로 만들어져 있어 늘 어긋났다. 이제 체험도 "실제 화면 코드"를
// 그대로 띄우고, 데이터만 이 가짜 백엔드에서 읽는다. 저장(insert/update)도 메모리에서만 일어나고
// 새로고침하면 처음 상태로 돌아간다. 운영 DB 에는 어떤 요청도 가지 않는다(체험 대화 demo-chat 만 예외).
//
// 지원 범위: 화면들이 실제로 쓰는 만큼만 — select(내장 관계 포함)·필터·정렬·범위·단건,
// insert/update/upsert/delete, rpc/함수 호출 표, realtime 채널·storage·auth 흉내.
/* eslint-disable @typescript-eslint/no-explicit-any */

export type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;
type Result = { data: any; error: any; count?: number | null; status?: number };
export type RpcHandler = (args: any, db: Tables) => any;
export type FnHandler = (body: any, db: Tables) => Promise<any> | any;

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Math.random().toString(36).slice(2)}`);

// ── select 문자열 해석: "a, b, alias:rel!inner(x, y(z))" ──────────────────
interface Embed { name: string; alias: string; inner: boolean; children: Embed[] }
function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function parseSelect(sel: string): Embed[] {
  const embeds: Embed[] = [];
  for (const part of splitTop(sel || '*')) {
    const i = part.indexOf('(');
    if (i < 0) continue;
    let head = part.slice(0, i).trim();
    const body = part.slice(i + 1, part.lastIndexOf(')'));
    let alias = '';
    if (head.includes(':')) [alias, head] = head.split(':').map(x => x.trim());
    const inner = head.includes('!inner');
    const name = head.split('!')[0].trim();
    embeds.push({ name, alias: alias || name, inner, children: parseSelect(body) });
  }
  return embeds;
}

const singular = (t: string) => t.replace(/ies$/, 'y').replace(/s$/, '');
/** 행 → 관계 표의 행(들). 외래키 이름 규칙(<단수>_id)으로 추측하고, 안 되면 역방향 */
function resolve(db: Tables, fromTable: string, row: Row, e: Embed): any {
  const target = db[e.name] ?? [];
  const FK_HINTS: Record<string, string[]> = {
    profiles: ['user_id', 'applicant_id', 'reviewer_id', 'profile_id'],
    exam_agent_sessions: ['agent_id', 'exam_agent_session_id'],
    exam_sessions: ['session_id', 'exam_session_id'],
  };
  const fkCandidates = FK_HINTS[e.name] ?? [`${singular(e.name)}_id`];
  for (const fk of fkCandidates) {
    if (fk in row) {
      const hit = target.find(r => r.id === row[fk]) ?? null;
      return hit ? withEmbeds(db, e.name, hit, e.children) : null;
    }
  }
  // 역방향: exam_sessions → answers.session_id 처럼 표 이름 전체 또는 마지막 단어로 외래키를 찾는다
  const s = singular(fromTable);
  const backs = [`${s}_id`, `${s.split('_').pop()}_id`];
  return target.filter(r => backs.some(k => r[k] === row.id)).map(r => withEmbeds(db, e.name, r, e.children));
}
function withEmbeds(db: Tables, table: string, row: Row, embeds: Embed[]): Row {
  if (!embeds.length) return { ...row };
  const out: Row = { ...row };
  for (const e of embeds) out[e.alias] = resolve(db, table, row, e);
  return out;
}

const get = (row: Row, path: string) => path.split('.').reduce<any>((v, k) => (Array.isArray(v) ? v.map(x => x?.[k]) : v?.[k]), row);
const like = (pattern: string, ci: boolean) => {
  const re = '^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$';
  return new RegExp(re, ci ? 'i' : '');
};

class Query implements PromiseLike<Result> {
  private filters: ((r: Row) => boolean)[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private lo = 0; private hi = Infinity;
  private mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private sel = '*'; private wantRows = true; private one: 'one' | 'maybe' | null = null;
  private payload: any = null; private conflict: string[] = ['id'];
  private countMode: string | null = null; private head = false;

  constructor(private db: Tables, private table: string) {}

  select(cols = '*', opts?: { count?: string; head?: boolean }) {
    this.sel = cols; this.wantRows = true;
    if (opts?.count) this.countMode = opts.count;
    if (opts?.head) this.head = true;
    return this;
  }
  insert(rows: Row | Row[]) { this.mode = 'insert'; this.payload = rows; this.wantRows = false; return this; }
  update(patch: Row) { this.mode = 'update'; this.payload = patch; this.wantRows = false; return this; }
  upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
    this.mode = 'upsert'; this.payload = rows; this.wantRows = false;
    if (opts?.onConflict) this.conflict = opts.onConflict.split(',').map(s => s.trim());
    return this;
  }
  delete() { this.mode = 'delete'; this.wantRows = false; return this; }

  private add(f: (r: Row) => boolean) { this.filters.push(f); return this; }
  eq(c: string, v: any) { return this.add(r => { const x = get(r, c); return Array.isArray(x) ? x.includes(v) : x === v; }); }
  neq(c: string, v: any) { return this.add(r => get(r, c) !== v); }
  gt(c: string, v: any) { return this.add(r => get(r, c) > v); }
  gte(c: string, v: any) { return this.add(r => get(r, c) >= v); }
  lt(c: string, v: any) { return this.add(r => get(r, c) < v); }
  lte(c: string, v: any) { return this.add(r => get(r, c) <= v); }
  in(c: string, vs: any[]) { return this.add(r => vs.includes(get(r, c))); }
  is(c: string, v: any) { return this.add(r => (v === null ? get(r, c) == null : get(r, c) === v)); }
  like(c: string, p: string) { const re = like(p, false); return this.add(r => re.test(String(get(r, c) ?? ''))); }
  ilike(c: string, p: string) { const re = like(p, true); return this.add(r => re.test(String(get(r, c) ?? ''))); }
  contains(c: string, v: any) { return this.add(r => { const x = get(r, c); return Array.isArray(x) && Array.isArray(v) ? v.every(i => x.includes(i)) : true; }); }
  not(c: string, op: string, v: any) {
    if (op === 'is') return this.add(r => (v === null ? get(r, c) != null : get(r, c) !== v));
    if (op === 'in') { const list = String(v).replace(/[()]/g, '').split(',').map(s => s.trim().replace(/^"|"$/g, '')); return this.add(r => !list.includes(String(get(r, c)))); }
    return this.add(r => get(r, c) !== v);
  }
  match(o: Row) { Object.entries(o).forEach(([k, v]) => this.eq(k, v)); return this; }
  filter(c: string, op: string, v: any) { return op === 'eq' ? this.eq(c, v) : op === 'in' ? this.not(c, 'x', null) : this; }
  or() { return this; }            // 체험 데이터에서는 넓게 보여 준다
  textSearch() { return this; }
  overlaps() { return this; }
  order(col: string, o?: { ascending?: boolean; foreignTable?: string; referencedTable?: string }) {
    if (!o?.foreignTable && !o?.referencedTable) this.orders.push({ col, asc: o?.ascending !== false });
    return this;
  }
  limit(n: number) { this.hi = this.lo + n - 1; return this; }
  range(a: number, b: number) { this.lo = a; this.hi = b; return this; }
  abortSignal() { return this; }
  returns() { return this; }
  throwOnError() { return this; }
  single() { this.one = 'one'; this.wantRows = true; return this; }
  maybeSingle() { this.one = 'maybe'; this.wantRows = true; return this; }
  csv() { return this; }

  private run(): Result {
    const db = this.db;
    const rows = (db[this.table] ??= []);
    const embeds = parseSelect(this.sel);
    const view = (r: Row) => withEmbeds(db, this.table, r, embeds);
    const matches = () => rows.filter(r => { const v = view(r); return this.filters.every(f => f(v)); });
    let affected: Row[] = [];

    if (this.mode === 'insert' || this.mode === 'upsert') {
      const list = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
      for (const p of list) {
        const hit = this.mode === 'upsert' ? rows.find(r => this.conflict.every(k => r[k] === p[k])) : undefined;
        if (hit) { Object.assign(hit, p, { updated_at: new Date().toISOString() }); affected.push(hit); }
        else { const n = { id: uid(), created_at: new Date().toISOString(), ...p }; rows.push(n); affected.push(n); }
      }
    } else if (this.mode === 'update') {
      affected = matches();
      affected.forEach(r => Object.assign(r, this.payload));
    } else if (this.mode === 'delete') {
      affected = matches();
      db[this.table] = rows.filter(r => !affected.includes(r));
    } else {
      affected = matches();
      for (const o of [...this.orders].reverse()) {
        affected = [...affected].sort((a, b) => {
          const x = get(a, o.col), y = get(b, o.col);
          if (x == null && y == null) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          return (x < y ? -1 : x > y ? 1 : 0) * (o.asc ? 1 : -1);
        });
      }
    }

    const count = this.countMode ? affected.length : null;
    let out: any = (this.mode === 'select' || this.wantRows) ? affected.map(view) : null;
    if (this.head) out = null;
    if (Array.isArray(out) && this.mode === 'select') out = out.slice(this.lo, this.hi === Infinity ? undefined : this.hi + 1);
    // !inner 관계는 비어 있으면 행을 뺀다
    for (const e of embeds.filter(e => e.inner)) {
      if (Array.isArray(out)) out = out.filter((r: Row) => (Array.isArray(r[e.alias]) ? r[e.alias].length : r[e.alias] != null));
    }
    if (this.one) {
      const one = Array.isArray(out) ? out[0] ?? null : out;
      if (!one && this.one === 'one') return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }, count };
      return { data: one, error: null, count };
    }
    return { data: out, error: null, count, status: 200 };
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: any) => B | PromiseLike<B>) | null): Promise<A | B> {
    return Promise.resolve().then(() => this.run()).then(ok, bad);
  }
}

export interface FakeOptions {
  tables: Tables;
  user: { id: string; email: string };
  rpc?: Record<string, RpcHandler>;
  functions?: Record<string, FnHandler>;
}

/** 실제 Supabase 클라이언트 객체의 메서드를 가짜로 바꿔 끼운다(이 페이지를 새로 불러오기 전까지). */
export function installFake(client: any, o: FakeOptions) {
  const db = o.tables;
  const user = { id: o.user.id, email: o.user.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const session = { access_token: 'demo', token_type: 'bearer', expires_in: 3600, refresh_token: 'demo', user };

  client.from = (t: string) => new Query(db, t);
  client.schema = () => client;
  client.rpc = (name: string, args?: any) => {
    const h = o.rpc?.[name];
    return Promise.resolve().then(() => {
      try { return { data: h ? h(args ?? {}, db) : null, error: null }; }
      catch (e: any) { return { data: null, error: { message: e?.message ?? String(e) } }; }
    });
  };
  // functions·storage 는 실제 클라이언트에서 읽기 전용 getter 라 대입 대신 속성을 새로 정의한다
  const realFunctions = client.functions;
  Object.defineProperty(client, 'functions', { configurable: true, value: {
    invoke: async (name: string, opts?: { body?: any }) => {
      const h = o.functions?.[name];
      if (!h) return { data: null, error: { message: '체험 화면에서는 실행되지 않는 기능입니다.' } };
      try { return { data: await h(opts?.body ?? {}, db), error: null }; }
      catch (e: any) { return { data: null, error: { message: e?.message ?? String(e) } }; }
    },
  } });
  const channel = () => {
    const ch: any = {
      on: () => ch,
      subscribe: (cb?: (s: string) => void) => { cb?.('SUBSCRIBED'); return ch; },
      send: async () => 'ok',
      track: async () => 'ok',
      untrack: async () => 'ok',
      presenceState: () => ({}),
      unsubscribe: async () => 'ok',
    };
    return ch;
  };
  client.channel = channel;
  client.removeChannel = async () => 'ok';
  client.removeAllChannels = async () => [];
  client.getChannels = () => [];
  Object.defineProperty(client, 'storage', { configurable: true, value: {
    from: () => ({
      upload: async (path: string) => ({ data: { path }, error: null }),
      download: async () => ({ data: null, error: { message: '체험 화면에서는 파일을 내려받을 수 없습니다.' } }),
      createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }),
      createSignedUrls: async () => ({ data: [], error: null }),
      getPublicUrl: () => ({ data: { publicUrl: '' } }),
      list: async () => ({ data: [], error: null }),
      remove: async () => ({ data: [], error: null }),
    }),
  } });
  client.auth = {
    ...client.auth,
    getUser: async () => ({ data: { user }, error: null }),
    getSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange: (cb: (e: string, s: any) => void) => { setTimeout(() => cb('INITIAL_SESSION', session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
    signOut: async () => { window.location.href = '/'; return { error: null }; },
    refreshSession: async () => ({ data: { session, user }, error: null }),
  };
  return { db, user, realFunctions };
}
