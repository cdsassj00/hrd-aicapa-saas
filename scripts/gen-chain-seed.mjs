#!/usr/bin/env node
/**
 * supabase/fixtures/chain/bank.mjs → 연속 과제 시드 SQL.
 *
 *   node scripts/gen-chain-seed.mjs > supabase/migrations/0053_chain_question_set.sql
 *
 * 0053 이 운영에 적용된 뒤에는 이 파일을 다시 만들어 덮어쓰지 않는다(migrate-db 는 새 파일만 적용).
 */
import { answerKeyOf, QUESTIONS, SET } from '../supabase/fixtures/chain/bank.mjs';

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const jsonb = (v) => `${lit(JSON.stringify(v))}::jsonb`;
const MIME = { '.md': 'text/markdown', '.csv': 'text/csv', '.txt': 'text/plain' };
const mimeOf = (m) => m.mime_type ?? MIME[m.path.slice(m.path.lastIndexOf('.'))] ?? 'text/plain';

const out = [];
const w = (s = '') => out.push(s);

w(`-- 0053_chain_question_set.sql
--
-- 연속 과제 세트(ai-chain-ops) 3문항. 세 단계가 한 작업 공간에서 이어진다
-- (answer_key.meta.workspace_group — exam-agent 가 같은 응시의 같은 묶음 문항에 샌드박스를 함께 쓴다).
--
-- 생성 파일이다. 직접 고치지 말고 supabase/fixtures/chain/ 을 고친 뒤
--   node scripts/gen-chain-seed.mjs > supabase/migrations/0053_chain_question_set.sql
-- 로 다시 만든다(운영 적용 전까지만. 적용 뒤 변경은 새 번호 파일로).

begin;

insert into public.question_sets (org_id, visibility, code, name, description)
select null, 'platform', v.code, v.name, v.description
from (values
    (${lit(SET.code)}, ${lit(SET.name)}, ${lit(SET.description)})
) as v(code, name, description)
where not exists (
  select 1 from public.question_sets s where s.org_id is null and s.code = v.code
);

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

insert into public.question_competencies (question_id, competency_id, weight)
select q.id, c.id, 1.00
from public.questions q
join public.competency_frameworks f on f.code = 'ai-competency-6'
join public.competencies c
  on c.framework_id = f.id
 and c.code = q.answer_key -> 'meta' ->> 'competency'
where q.org_id is null
  and q.answer_key -> 'meta' ->> 'source' = 'cdsa/chain'
on conflict (question_id, competency_id) do nothing;

insert into public.question_set_items (set_id, question_id, sort_order)
select s.id, q.id, (q.answer_key -> 'meta' ->> 'sort')::int
from public.questions q
join public.question_sets s
  on s.org_id is null
 and s.code = q.answer_key -> 'meta' ->> 'set'
where q.org_id is null
  and q.answer_key -> 'meta' ->> 'source' = 'cdsa/chain'
on conflict (set_id, question_id) do nothing;

commit;`);

process.stdout.write(out.join('\n') + '\n');
