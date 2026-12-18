#!/usr/bin/env node
/**
 * supabase/fixtures/judgment/bank.mjs → 판단력 문항 시드 SQL.
 *
 *   node scripts/gen-judgment-seed.mjs > supabase/migrations/0052_judgment_question_bank.sql
 *
 * 0052 가 운영에 적용된 뒤에는 이 파일을 다시 만들어 덮어쓰지 않는다(migrate-db 는 새 파일만
 * 적용한다). 문항을 고치려면 새 번호 마이그레이션을 만든다.
 */
import { answerKeyOf, QUESTIONS, SET } from '../supabase/fixtures/judgment/bank.mjs';

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const jsonb = (v) => `${lit(JSON.stringify(v))}::jsonb`;
const MIME = { '.md': 'text/markdown', '.csv': 'text/csv', '.txt': 'text/plain' };
const mimeOf = (m) => m.mime_type ?? MIME[m.path.slice(m.path.lastIndexOf('.'))] ?? 'text/plain';

const out = [];
const w = (s = '') => out.push(s);

w(`-- 0052_judgment_question_bank.sql
--
-- 생성형 AI 판단력 문항 6개(ai-judgment 세트)와 함정 대조 결과 저장 표.
--
-- 생성 파일이다. 직접 고치지 말고 supabase/fixtures/judgment/bank.mjs 를 고친 뒤
--   node scripts/gen-judgment-seed.mjs > supabase/migrations/0052_judgment_question_bank.sql
-- 로 다시 만든다(운영 적용 전까지만. 적용 뒤 변경은 새 번호 파일로).
--
-- 판단력 문항은 자료에 함정을 심어 두고 응시자가 찾아내는지 본다. 함정 발견·오탐은
-- answer_key.trap_check 와 정답 대조로 채점한다(_shared/judgmentTraps.ts, ai-grade).
-- 함정별 결과는 정답이 드러나므로 응시자가 읽는 answers 가 아니라 평가자만 읽는
-- answer_trap_checks 에 둔다.

begin;

-- ===========================================================================
-- 1. 함정 대조 결과 (답안당 한 건)
-- ===========================================================================
create table if not exists public.answer_trap_checks (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  session_id  uuid not null references public.exam_sessions(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  answer_id   uuid not null unique references public.answers(id) on delete cascade,
  payload     jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table public.answer_trap_checks is
  '판단력 문항의 함정 대조 결과(찾은 함정·놓친 함정·오탐·AI 교차 판단 불일치). ai-grade 만 쓰고 평가자만 읽는다';

create index if not exists answer_trap_checks_session_idx on public.answer_trap_checks (session_id);
create index if not exists answer_trap_checks_org_idx on public.answer_trap_checks (org_id);

-- 세션·답안과 조직이 어긋난 행을 막는다(service_role 이 잘못 넣어도 테넌트 경계가 깨지지 않게)
create or replace function public._answer_trap_checks_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.answers a
    join public.exam_sessions s on s.id = a.session_id
    where a.id = new.answer_id and a.session_id = new.session_id
      and a.question_id = new.question_id and s.org_id = new.org_id
  ) then
    raise exception '답안·세션·문항·조직이 일치하지 않습니다' using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public._answer_trap_checks_guard() from public, anon, authenticated;

drop trigger if exists answer_trap_checks_guard on public.answer_trap_checks;
create trigger answer_trap_checks_guard
  before insert or update on public.answer_trap_checks
  for each row execute function public._answer_trap_checks_guard();

alter table public.answer_trap_checks enable row level security;

drop policy if exists "answer trap checks read" on public.answer_trap_checks;
create policy "answer trap checks read" on public.answer_trap_checks
  for select to authenticated
  using (public.is_platform_admin() or public.is_org_examiner(org_id));

revoke insert, update, delete, truncate on public.answer_trap_checks from anon, authenticated;
revoke select on public.answer_trap_checks from anon;
grant select on public.answer_trap_checks to authenticated;
grant all on public.answer_trap_checks to service_role;

-- ===========================================================================
-- 2. 문항 세트 (플랫폼 공용)
-- ===========================================================================
insert into public.question_sets (org_id, visibility, code, name, description)
select null, 'platform', v.code, v.name, v.description
from (values
    (${lit(SET.code)}, ${lit(SET.name)}, ${lit(SET.description)})
) as v(code, name, description)
where not exists (
  select 1 from public.question_sets s where s.org_id is null and s.code = v.code
);

-- ===========================================================================
-- 3. 문항
-- ===========================================================================
insert into public.questions
  (org_id, visibility, type, content, difficulty, points, answer_key, rubric, code, is_active)
select null, 'platform', 'work_based'::public.question_type, v.content,
       v.difficulty::public.question_difficulty, v.points, v.answer_key, null, v.code, true
from (values`);
QUESTIONS.forEach((q, i) => {
  w(`    (${lit(q.code)}, ${lit(q.content)}, ${lit(q.difficulty)}, ${q.points}, ${jsonb(answerKeyOf(q))})${i < QUESTIONS.length - 1 ? ',' : ''}`);
});
w(`) as v(code, content, difficulty, points, answer_key)
where not exists (
  select 1 from public.questions x where x.org_id is null and x.code = v.code
);

-- ===========================================================================
-- 4. 실습 자료 (question_fixtures, 0032)
-- ===========================================================================
insert into public.question_fixtures (question_id, path, mime_type, sort_order, content)
select q.id, v.path, v.mime_type, v.sort_order, v.content
from public.questions q
join (values`);
const rows = [];
for (const q of QUESTIONS) {
  q.materials.forEach((m, i) => rows.push(`    (${lit(q.code)}, ${lit(m.path)}, ${lit(mimeOf(m))}, ${(i + 1) * 10}, ${lit(m.content)})`));
}
w(rows.join(',\n'));
w(`) as v(code, path, mime_type, sort_order, content) on v.code = q.code
where q.org_id is null
on conflict (question_id, path) do nothing;

-- ===========================================================================
-- 5. 문항 × 역량 매핑 (answer_key.meta.competency 기준)
-- ===========================================================================
insert into public.question_competencies (question_id, competency_id, weight)
select q.id, c.id, 1.00
from public.questions q
join public.competency_frameworks f on f.code = 'ai-competency-6'
join public.competencies c
  on c.framework_id = f.id
 and c.code = q.answer_key -> 'meta' ->> 'competency'
where q.org_id is null
  and q.answer_key -> 'meta' ->> 'source' = 'cdsa/judgment'
on conflict (question_id, competency_id) do nothing;

-- ===========================================================================
-- 6. 세트 담기 (answer_key.meta.set / .sort 기준)
-- ===========================================================================
insert into public.question_set_items (set_id, question_id, sort_order)
select s.id, q.id, (q.answer_key -> 'meta' ->> 'sort')::int
from public.questions q
join public.question_sets s
  on s.org_id is null
 and s.code = q.answer_key -> 'meta' ->> 'set'
where q.org_id is null
  and q.answer_key -> 'meta' ->> 'source' = 'cdsa/judgment'
on conflict (set_id, question_id) do nothing;

commit;`);

process.stdout.write(out.join('\n') + '\n');
