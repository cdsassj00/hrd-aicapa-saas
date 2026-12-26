# 문제은행 1단계 — 태그 정리 · 비활성 문항 숨김 · 시험 만들기 필터와 구성 요약 · 시험 등급 비움 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 모든 문항의 분류를 표준 분류(6대 역량 연결 + `answer_key.meta`) 하나로 모으고, 시험 만들기 화면에서 축·분야·난이도로 고르며 구성 요약을 보게 하고, 비활성 문항을 고객사에서 숨기고, 시험 등급 기본값을 비운다.

**Architecture:** 분류 규칙(축 도출·분야 판정)과 구성 요약 계산은 Deno·Vite가 함께 쓰는 순수 TS 모듈(`supabase/functions/_shared/`)에 두고 `src/lib`에서 다시 내보낸다(`questionShape.ts`와 같은 방식). 화면은 이 모듈만 부른다. 비활성 문항 출제 차단은 기존 트리거 함수 `check_exam_question()`을 새 마이그레이션으로 바꿔 DB에서도 막는다. 문항 편집·업로드 저장은 분류 저장 헬퍼 하나로 모은다.

**Tech Stack:** Vite + React 18 + TypeScript, shadcn-ui, Vitest + Testing Library, Supabase(Postgres 15, PostgREST), psql 기반 DB 테스트(`scripts/db-test.sh`).

**Spec:** `docs/superpowers/specs/2026-12-21-question-bank-design.md` (§5-1~5-4, §7의 1단계)

## Global Constraints

- 마이그레이션은 `supabase/migrations/`에 **새 파일**로만 추가한다. 다음 번호는 `0054`. 이미 있는 파일은 고치지 않는다.
- 새 테이블은 만들지 않는다. 분류는 `questions.answer_key.meta`와 `question_competencies`에만 쓴다.
- 비즈니스 로직(축 도출, 구성 요약 계산)은 순수 TS 모듈에 둔다. Deno·Vite 양쪽에서 import하므로 외부 의존성을 쓰지 않는다.
- 축 도출표: `CAP.B`·`LIT`→맥락 설계, `CAP.E`→판단·검증, `CAP.C`·`CAP.D`→실행·자동화, `CAP.A`→과업 완수, `CAP.F`→개선 기획. `meta.axis`(한글 라벨)가 있으면 그것이 우선한다.
- 문항에는 등급을 두지 않는다. 난이도는 하·중·상(저장값 `easy`·`medium`·`hard`)이다. 기존 `meta.level`·`meta.tier`·`answer_key.category`·`answer_key.grade` 값은 **지우지 않고**, 화면·필터·요약에서 쓰지 않는다.
- 구성 요약 경고는 세 가지(빈 축, 미분류, 같은 설계 카드 중복)이고 **어떤 경고도 저장·생성을 막지 않는다.**
- 비활성(`is_active=false`) 문항은 고객사 관리자에게 선택지로 보이지 않고 회차에 새로 넣을 수 없다. 플랫폼 관리자는 "비활성" 표시와 함께 보고 고를 수 있다. 이미 시험에 들어간 비활성 문항은 그 시험에서 그대로 동작한다.
- 6대 역량 프레임워크 코드는 `ai-competency-6`, 역량 코드는 `CAP.A`~`CAP.F`, `LIT`.
- 화면 문구는 한국어. 커밋 메시지 끝에는 세션의 Co-Authored-By / Claude-Session 두 줄을 붙인다.

## Review Focus

1. **분류가 없는 고객사 문항**(운영 DB에 9개, `meta`·역량 연결 없음): 목록·선택 화면·구성 요약에서 오류 없이 "미분류"로 보이고, 편집 화면은 빈 역량으로 열린다. → Task 2, Task 8 테스트.
2. **나중에 비활성이 된 문항이 들어 있는 시험을 고객사 관리자가 다시 저장**(순서만 바꿈): 실패하면 안 된다. → Task 3 DB 테스트(UPDATE 허용), Task 4 테스트(유지 문항은 insert에 안 들어감).
3. **배점 합이 0이거나 문항을 하나도 고르지 않음**: 비율이 `NaN%`로 보이면 안 되고 경고도 없다. → Task 2, Task 5 테스트.
4. **알 수 없는 축 라벨이나 옛 프레임워크 역량 코드**(`meta.axis='기타'`, `GEN` 등): 오류 없이 축 없음 → 미분류. → Task 1, Task 2 테스트.
5. **옛 JSON·엑셀 업로드**(`tags:["공공"]`만 있고 `sector` 없음): 분야가 `public`으로 잡힌다. → Task 9 테스트.

---

### Task 1: 분류 기준 모듈

**Files:**
- Create: `supabase/functions/_shared/questionTaxonomy.ts`
- Create: `src/lib/questionTaxonomy.ts` (한 줄: `export * from '../../supabase/functions/_shared/questionTaxonomy';`)
- Test: `src/test/questionTaxonomy.test.ts`

**Interfaces:**
- Produces:
  - `type CompetencyCode = 'CAP.A'|'CAP.B'|'CAP.C'|'CAP.D'|'CAP.E'|'CAP.F'|'LIT'`
  - `COMPETENCY_CODES: readonly CompetencyCode[]` = `['CAP.A','CAP.B','CAP.C','CAP.D','CAP.E','CAP.F','LIT']`
  - `COMPETENCY_LABELS: Record<CompetencyCode,string>` = 자기주도 과업완수 / 과업 구조화 / 업무 자동화 / 산출물 재현·변환 / 비판적 검증 / 전략기획·커뮤니케이션 / AI 리터러시
  - `type Axis = 'context'|'judgment'|'execution'|'completion'|'improvement'`
  - `AXIS_ORDER: readonly Axis[]` (위 순서), `AXIS_LABELS: Record<Axis,string>` = 맥락 설계 / 판단·검증 / 실행·자동화 / 과업 완수 / 개선 기획
  - `type Sector = 'common'|'public'|'private'`, `SECTOR_LABELS` = 공통 / 공공 / 민간
  - `type JudgmentPoint = 'source_check'|'rule_conflict'|'method_choice'|'stop_scope'|'responsibility'`, `JUDGMENT_POINT_LABELS` = 자료 대조 / 조직 규정 / 방법 선택 / 멈춤·범위 / 공개·책임
  - `isCompetencyCode(v: unknown): v is CompetencyCode`
  - `axisOfCompetency(code: string): Axis | null`
  - `axisFromLabel(label: unknown): Axis | null` — `AXIS_LABELS`의 한글 라벨 정확히 일치만
  - `primaryAxis(metaAxis: unknown, competencies: { code: string; weight?: number | null }[]): Axis | null` — `axisFromLabel(metaAxis)`가 있으면 그것. 없으면 가중치(없으면 1)가 가장 큰 역량의 축, 동률이면 배열 앞쪽. 도출 불가면 `null`
  - `parseSector(v: unknown): Sector | null`
  - `sectorFromInput(input: { sector?: unknown; tags?: unknown }): Sector` — 유효한 `sector` 우선, 없으면 `tags`에 '공공'→`public`, '민간'→`private`, 둘 다 없으면 `common`

- [ ] **Step 1: 실패하는 테스트 작성** — `src/test/questionTaxonomy.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { axisOfCompetency, axisFromLabel, primaryAxis, parseSector, sectorFromInput, isCompetencyCode } from '@/lib/questionTaxonomy';

describe('axisOfCompetency', () => {
  it('도출표대로 축을 준다', () => {
    expect(axisOfCompetency('CAP.B')).toBe('context');
    expect(axisOfCompetency('LIT')).toBe('context');
    expect(axisOfCompetency('CAP.E')).toBe('judgment');
    expect(axisOfCompetency('CAP.C')).toBe('execution');
    expect(axisOfCompetency('CAP.D')).toBe('execution');
    expect(axisOfCompetency('CAP.A')).toBe('completion');
    expect(axisOfCompetency('CAP.F')).toBe('improvement');
  });
  it('옛 프레임워크·모르는 코드는 null', () => {
    expect(axisOfCompetency('GEN')).toBeNull();
    expect(axisOfCompetency('')).toBeNull();
  });
});

describe('primaryAxis', () => {
  it('meta.axis 라벨이 우선한다', () => {
    expect(primaryAxis('개선 기획', [{ code: 'CAP.E' }])).toBe('improvement');
  });
  it('라벨이 없거나 모르면 가중치가 가장 큰 역량', () => {
    expect(primaryAxis(undefined, [{ code: 'CAP.E', weight: 0.5 }, { code: 'CAP.F', weight: 1 }])).toBe('improvement');
    expect(primaryAxis('기타', [{ code: 'CAP.E' }])).toBe('judgment');
  });
  it('동률이면 앞쪽, 도출 불가면 null', () => {
    expect(primaryAxis(null, [{ code: 'CAP.A' }, { code: 'CAP.E' }])).toBe('completion');
    expect(primaryAxis(null, [{ code: 'GEN' }])).toBeNull();
    expect(primaryAxis(null, [])).toBeNull();
  });
});

describe('sector', () => {
  it('parseSector 는 세 값만', () => {
    expect(parseSector('public')).toBe('public');
    expect(parseSector('edu')).toBeNull();
    expect(parseSector(undefined)).toBeNull();
  });
  it('sectorFromInput: sector > 태그 > common', () => {
    expect(sectorFromInput({ sector: 'private', tags: ['공공'] })).toBe('private');
    expect(sectorFromInput({ tags: ['공공'] })).toBe('public');
    expect(sectorFromInput({ tags: ['민간'] })).toBe('private');
    expect(sectorFromInput({})).toBe('common');
  });
});

it('isCompetencyCode', () => {
  expect(isCompetencyCode('CAP.F')).toBe(true);
  expect(isCompetencyCode('CAP.G')).toBe(false);
});

it('axisFromLabel 은 정확한 라벨만', () => {
  expect(axisFromLabel('판단·검증')).toBe('judgment');
  expect(axisFromLabel('판단 검증')).toBeNull();
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/questionTaxonomy.test.ts` → FAIL (모듈 없음)
- [ ] **Step 3: `questionTaxonomy.ts` 구현** — 위 Interfaces 그대로. 파일 머리 주석에 "축은 저장하지 않고 도출한다(설계 §5-1)"를 남긴다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `git add supabase/functions/_shared/questionTaxonomy.ts src/lib/questionTaxonomy.ts src/test/questionTaxonomy.test.ts && git commit -m "문항 분류 기준 모듈: 6대 역량→축 도출, 분야 판정"`

---

### Task 2: 구성 요약 계산

**Files:**
- Create: `supabase/functions/_shared/questionComposition.ts`, `src/lib/questionComposition.ts` (다시 내보내기)
- Modify: `supabase/functions/_shared/questionShape.ts` (상수 하나 추가)
- Test: `src/test/questionComposition.test.ts`

**Interfaces:**
- Consumes: Task 1의 `Axis`, `Sector`, `JudgmentPoint`, `primaryAxis`, `parseSector`, `AXIS_ORDER`
- Produces:
  - `QUESTION_SELECT_CLASSIFIED = QUESTION_SELECT + ', question_competencies(weight, competencies(code, name))'` (in `questionShape.ts`). `toLegacyQuestion`은 `question_competencies`를 `...rest`로 그대로 넘기므로 수정하지 않는다.
  - `interface CompositionItem { id: string; type: string; points: number; difficulty: 'easy'|'medium'|'hard'; sector: Sector | null; axis: Axis | null; judgmentPoints: JudgmentPoint[]; card: string | null }`
  - `type CompositionWarning = { kind: 'empty_axis'; axes: Axis[] } | { kind: 'unclassified'; count: number } | { kind: 'duplicate_card'; cards: string[] }`
  - `interface CompositionSummary { count: number; totalPoints: number; byType: Record<string, number>; byAxis: Record<Axis, { count: number; points: number }>; bySector: Record<Sector, number>; byDifficulty: Record<'easy'|'medium'|'hard', number>; byJudgmentPoint: Record<JudgmentPoint, number>; unclassified: number; warnings: CompositionWarning[] }`
  - `toCompositionItem(row: any): CompositionItem` — DB 행이든 `toLegacyQuestion` 결과든 받는다. 배점은 `max_score ?? points ?? 0`. 역량은 `question_competencies[].{weight, competencies.code}`. 분야는 `parseSector(meta.sector)`(없으면 `null`). 판단 지점은 `meta.judgment_points` 중 유효한 코드만. 카드는 `meta.card`(문자열이 아니면 `null`).
  - `summarizeComposition(items: CompositionItem[]): CompositionSummary` — 미분류 = `axis === null || sector === null`. 미분류 문항은 `byAxis`·`bySector`에 넣지 않는다. 경고는 `count > 0`일 때만, 순서 `empty_axis` → `unclassified` → `duplicate_card`. `duplicate_card.cards`는 2문항 이상인 카드 코드, 정렬.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, expect, it } from 'vitest';
import { toCompositionItem, summarizeComposition } from '@/lib/questionComposition';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'q1', type: 'multiple_choice', points: 10, difficulty: 'easy',
  answer_key: { meta: { sector: 'common' } },
  question_competencies: [{ weight: 1, competencies: { code: 'CAP.E', name: '비판적 검증 역량' } }],
  ...over,
});

describe('toCompositionItem', () => {
  it('DB 행에서 축·분야·배점을 읽는다', () => {
    expect(toCompositionItem(row())).toMatchObject({ id: 'q1', points: 10, axis: 'judgment', sector: 'common', judgmentPoints: [], card: null });
  });
  it('펼친 행(max_score)도 읽는다', () => {
    expect(toCompositionItem({ ...row(), points: undefined, max_score: 7 }).points).toBe(7);
  });
  it('meta·역량이 없는 고객사 문항은 축·분야 null', () => {
    expect(toCompositionItem({ id: 'o1', type: 'essay', points: 5, difficulty: 'medium', answer_key: { category: '데이터분석' } }))
      .toMatchObject({ axis: null, sector: null });
  });
  it('모르는 판단 지점 코드는 버린다', () => {
    const item = toCompositionItem(row({ answer_key: { meta: { sector: 'public', judgment_points: ['source_check', 'xx'], card: 'CTX-1' } } }));
    expect(item.judgmentPoints).toEqual(['source_check']);
    expect(item.card).toBe('CTX-1');
  });
});

describe('summarizeComposition', () => {
  it('빈 선택: 0과 경고 없음', () => {
    const s = summarizeComposition([]);
    expect(s.count).toBe(0);
    expect(s.totalPoints).toBe(0);
    expect(s.warnings).toEqual([]);
  });
  it('유형·축·분야·난이도·판단 지점을 센다', () => {
    const items = [
      toCompositionItem(row()),
      toCompositionItem(row({ id: 'q2', type: 'work_based', points: 30, difficulty: 'hard',
        answer_key: { meta: { sector: 'public', judgment_points: ['responsibility'] } },
        question_competencies: [{ weight: 1, competencies: { code: 'CAP.F' } }] })),
    ];
    const s = summarizeComposition(items);
    expect(s).toMatchObject({ count: 2, totalPoints: 40, byType: { multiple_choice: 1, work_based: 1 },
      bySector: { common: 1, public: 1, private: 0 }, byDifficulty: { easy: 1, medium: 0, hard: 1 }, unclassified: 0 });
    expect(s.byAxis.judgment).toEqual({ count: 1, points: 10 });
    expect(s.byAxis.improvement).toEqual({ count: 1, points: 30 });
    expect(s.byJudgmentPoint.responsibility).toBe(1);
    expect(s.warnings[0]).toEqual({ kind: 'empty_axis', axes: ['context', 'execution', 'completion'] });
  });
  it('미분류·카드 중복 경고', () => {
    const a = toCompositionItem(row({ id: 'a', answer_key: { meta: { sector: 'common', card: 'CTX-1' } } }));
    const b = toCompositionItem(row({ id: 'b', answer_key: { meta: { sector: 'private', card: 'CTX-1' } } }));
    const c = toCompositionItem({ id: 'c', type: 'essay', points: 0, difficulty: 'medium', answer_key: {} });
    const s = summarizeComposition([a, b, c]);
    expect(s.unclassified).toBe(1);
    expect(s.warnings).toContainEqual({ kind: 'unclassified', count: 1 });
    expect(s.warnings).toContainEqual({ kind: 'duplicate_card', cards: ['CTX-1'] });
  });
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/questionComposition.test.ts` → FAIL
- [ ] **Step 3: 구현** — `questionComposition.ts`의 두 함수와 `questionShape.ts`의 `QUESTION_SELECT_CLASSIFIED`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `npx vitest run src/test/questionTaxonomy.test.ts` 도 PASS 유지.
- [ ] **Step 5: 커밋** — `git commit -m "구성 요약 계산: 유형·축·분야·난이도·판단 지점 분포와 경고"` (위 4개 파일)

---

### Task 3: 비활성 문항 출제 가드 (DB)

**Files:**
- Create: `supabase/migrations/0054_inactive_question_guard.sql`
- Create: `supabase/tests/inactive_question_guard.sql`
- Modify: `scripts/db-test.sh` (마지막 블록 뒤에 같은 형식으로 추가: `echo "▶ 비활성 문항 출제 가드 테스트: ..."` + `-f "$ROOT/supabase/tests/inactive_question_guard.sql"`)

**Interfaces:**
- Produces: `public.check_exam_question()`의 새 정의. 0007 정의를 그대로 옮기고 다음만 더한다.
  - 문항 조회에 `is_active`를 함께 읽는다.
  - 라이선스 검사 뒤에 `if tg_op = 'INSERT' and not coalesce(_q.is_active, true) and not public.is_platform_admin() then raise exception '비활성 문항은 출제할 수 없습니다' using errcode = 'insufficient_privilege'; end if;`
  - `revoke all on function public.check_exam_question() from public, anon, authenticated;`를 다시 둔다.
  - 트리거(`exam_questions_check`)는 그대로 쓴다. UPDATE(순서 변경)는 막지 않는다.

- [ ] **Step 1: 실패하는 DB 테스트 작성** — `supabase/tests/inactive_question_guard.sql`. `chain_questions.sql`·`rbac_smoke.sql` 형식(`begin` … `rollback`, `pg_temp.assert`)을 따른다.
  - 준비: 조직 A, `org_admin` 사용자, 플랫폼 관리자 사용자, A의 회차 1개, 공용 문항 2개(`visibility='platform'`, `org_id null`, 하나는 `is_active=false`). UUID 접두어는 `54`.
  - 검사 1: 조직 관리자로(`set local role authenticated` + `request.jwt.claims`) 비활성 문항 INSERT → 예외가 나야 한다(`begin … exception when insufficient_privilege` 블록에서 플래그로 확인).
  - 검사 2: 같은 조직 관리자로 활성 문항 INSERT → 성공.
  - 검사 3: 플랫폼 관리자로 비활성 문항 INSERT → 성공.
  - 검사 4: 조직 관리자로 검사 3에서 들어간 비활성 문항 행의 `order_num` UPDATE → 성공.
  - 끝에 `select '✅ 비활성 문항 출제 가드 통과';`
- [ ] **Step 2: 실패 확인** — 로컬 DB에 0001~0053을 적용한 상태에서 `DB_URL=<로컬> ./scripts/db-test.sh` → 검사 1에서 FAIL (아직 막지 않음). 로컬 DB가 없으면 `supabase start` 후 기본 `DB_URL` 사용.
- [ ] **Step 3: 마이그레이션 작성** — 위 Interfaces대로 `0054_inactive_question_guard.sql`. 머리 주석에 "설계 §5-3: 비활성 문항은 고객사가 새로 출제할 수 없다. 이미 들어간 문항의 순서 변경은 허용".
- [ ] **Step 4: 통과 확인** — 0054 적용 후 `./scripts/db-test.sh` → 모든 블록 통과, `✅ 비활성 문항 출제 가드 통과` 출력.
- [ ] **Step 5: 커밋** — `git commit -m "비활성 문항은 고객사가 새로 출제할 수 없게(0054)"` (3개 파일)

---

### Task 4: 시험 문항 저장 규칙 (선택 화면용 순수 함수)

**Files:**
- Create: `src/lib/examQuestionSave.ts`
- Test: `src/test/examQuestionSave.test.ts`

**Interfaces:**
- Produces:
  - `pickerVisible(q: { id: string; is_active?: boolean | null }, opts: { isPlatformAdmin: boolean; assignedIds: ReadonlySet<string> }): boolean` — 활성(또는 값 없음)이면 `true`. 비활성이면 플랫폼 관리자이거나 이미 이 시험에 배정된 문항일 때만 `true`.
  - `planExamQuestionSave(prevIds: string[], nextIds: string[]): { remove: string[]; insert: { question_id: string; order_num: number }[]; reorder: { question_id: string; order_num: number }[] }` — `order_num`은 `nextIds`에서의 위치 + 1. `remove` = prev에만 있는 것. `insert` = next에만 있는 것. `reorder` = 둘 다 있고 위치가 바뀐 것.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, expect, it } from 'vitest';
import { pickerVisible, planExamQuestionSave } from '@/lib/examQuestionSave';

describe('pickerVisible', () => {
  const none = new Set<string>();
  it('활성 문항은 모두에게 보인다', () => {
    expect(pickerVisible({ id: 'a', is_active: true }, { isPlatformAdmin: false, assignedIds: none })).toBe(true);
    expect(pickerVisible({ id: 'a' }, { isPlatformAdmin: false, assignedIds: none })).toBe(true);
  });
  it('비활성은 고객사에 숨기고, 플랫폼 관리자·이미 배정된 경우만 보인다', () => {
    expect(pickerVisible({ id: 'x', is_active: false }, { isPlatformAdmin: false, assignedIds: none })).toBe(false);
    expect(pickerVisible({ id: 'x', is_active: false }, { isPlatformAdmin: true, assignedIds: none })).toBe(true);
    expect(pickerVisible({ id: 'x', is_active: false }, { isPlatformAdmin: false, assignedIds: new Set(['x']) })).toBe(true);
  });
});

describe('planExamQuestionSave', () => {
  it('유지 문항은 다시 넣지 않고 순서만 바꾼다', () => {
    const plan = planExamQuestionSave(['a', 'b', 'c'], ['c', 'a', 'd']);
    expect(plan.remove).toEqual(['b']);
    expect(plan.insert).toEqual([{ question_id: 'd', order_num: 3 }]);
    expect(plan.reorder).toEqual([{ question_id: 'c', order_num: 1 }, { question_id: 'a', order_num: 2 }]);
    expect(plan.insert.map(i => i.question_id)).not.toContain('a');
  });
  it('변화 없음', () => {
    expect(planExamQuestionSave(['a', 'b'], ['a', 'b'])).toEqual({ remove: [], insert: [], reorder: [] });
  });
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/examQuestionSave.test.ts` → FAIL
- [ ] **Step 3: 구현** — `src/lib/examQuestionSave.ts`
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `git commit -m "시험 문항 저장 규칙: 비활성 노출 기준, 바뀐 것만 저장"`

---

### Task 5: 구성 요약 패널 컴포넌트

**Files:**
- Create: `src/components/exam/CompositionSummaryPanel.tsx`
- Test: `src/test/compositionSummaryPanel.test.tsx`

**Interfaces:**
- Consumes: Task 2 `CompositionSummary`. Task 1 라벨들(`AXIS_LABELS`, `SECTOR_LABELS`, `JUDGMENT_POINT_LABELS`, `AXIS_ORDER`). 기존 `questionTypeLabels`(`@/components/question-bank/questionTypes`)와 `difficultyLabels`(하·중·상).
- Produces: `export default function CompositionSummaryPanel(props: { summary: CompositionSummary; className?: string }): JSX.Element`
  - 첫 줄: `구성 요약 — {count}문항 · {totalPoints}점`
  - 줄 머리: `유형`, `역량 축`, `분야`, `난이도`, `판단 지점`(합이 0이면 줄 생략)
  - 축은 `맥락 설계 1(10%)` 형식. 비율은 `totalPoints > 0`일 때 `Math.round(points / totalPoints * 100)`, 아니면 `0%`. 0문항인 축도 `과업 완수 0`으로 보인다.
  - 경고 문구(앞에 ⚠):
    - `empty_axis` → `{축 라벨들 '·'로 연결} 축 문항이 없습니다`
    - `unclassified` → `미분류(역량·분야 없음) {count}문항`
    - `duplicate_card` → `같은 설계 카드의 문항이 함께 들어 있습니다: {cards ', '로 연결}`
  - `count === 0`이면 `구성 요약 — 0문항 · 0점`과 "문항을 고르면 구성이 보입니다" 한 줄만 보인다.

- [ ] **Step 1: 실패하는 테스트 작성** — `summarizeComposition`으로 만든 요약을 렌더한다.
  - 2문항(Task 2 테스트의 두 행): 화면에 `구성 요약 — 2문항 · 40점`, `판단·검증 1(25%)`, `개선 기획 1(75%)`, `⚠ 맥락 설계·실행·자동화·과업 완수 축 문항이 없습니다`가 있다.
  - 배점 0 문항 하나: `NaN`이 화면 어디에도 없다(`expect(container.textContent).not.toContain('NaN')`).
  - 빈 요약: `문항을 고르면 구성이 보입니다`가 있고 `⚠`가 없다.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/compositionSummaryPanel.test.tsx` → FAIL
- [ ] **Step 3: 구현** — 작은 글씨(`text-[12px]`), 줄마다 라벨 열 고정폭. 경고는 `text-warning`. 기존 화면 톤을 따른다.
- [ ] **Step 4: 통과 확인** → PASS
- [ ] **Step 5: 커밋** — `git commit -m "구성 요약 패널"`

---

### Task 6: 문항 선택 화면 개편

**Files:**
- Modify: `src/components/exam/QuestionPickerDialog.tsx`

**Interfaces:**
- Consumes: `QUESTION_SELECT_CLASSIFIED`(Task 2), `toCompositionItem`·`summarizeComposition`(Task 2), `primaryAxis`·`parseSector`·`AXIS_LABELS`·`SECTOR_LABELS`·`AXIS_ORDER`(Task 1), `pickerVisible`·`planExamQuestionSave`(Task 4), `CompositionSummaryPanel`(Task 5), `useAuth().isPlatformAdmin`(`@/contexts/AuthContext`)

- [ ] **Step 1: 조회 바꾸기** — 문항 조회를 `select(QUESTION_SELECT_CLASSIFIED)`로 바꾼다. 처음 불러온 배정 목록(`exam_questions`)을 `initialIds` 상태로 따로 보관한다(저장 계획의 `prevIds`).
- [ ] **Step 2: 필터 교체**
  - `gradeFilter`·`catFilter`와 그 `Select` 두 개를 없앤다.
  - `axisFilter`(전체 + `AXIS_ORDER` 라벨 + "미분류")와 `sectorFilter`(전체 + 공통·공공·민간)를 넣는다.
  - 필터 판정은 `toCompositionItem(q)`의 `axis`·`sector`로 한다.
  - 목록 대상은 `pickerVisible(q, { isPlatformAdmin, assignedIds: new Set(initialIds) })`인 문항만이다.
  - 정렬 키 `grade`·`category`를 `axis`·`sector`로 바꾼다.
- [ ] **Step 3: 열 교체**
  - `등급`·`카테고리` 열을 `축`(축 라벨 + 주 역량 코드, 없으면 `미분류` 회색)과 `분야`(라벨, 없으면 `-`) 열로 바꾼다.
  - 비활성 문항은 내용 열 앞에 `비활성` 배지를 붙인다.
  - `GradeBadge`·`categoryColors` import는 쓰지 않으면 지운다.
- [ ] **Step 4: 구성 요약 붙이기**
  - 상단의 "선택된 문제 · 총 배점" 줄을 `<CompositionSummaryPanel summary={summarizeComposition(orderedIds → 문항 → toCompositionItem)} />`으로 바꾼다. `useMemo`, 의존성은 `orderedIds`와 `allQuestions`.
  - 검색 결과 개수 표시는 패널 아래 한 줄로 남긴다.
- [ ] **Step 5: 저장 바꾸기** — `saveQuestionSelection`은 `planExamQuestionSave(initialIds, orderedIds)`를 따른다.
  1. `remove`는 `.delete().eq('exam_id', examId).in('question_id', remove)`
  2. `reorder`는 행마다 `.update({ order_num }).eq('exam_id', examId).eq('question_id', id)`
  3. `insert`는 기존처럼 `inheritOrg` 배열 insert
  - 어느 단계든 에러가 나면 지금처럼 토스트를 띄우고 멈춘다. 성공 토스트 문구는 유지한다.
- [ ] **Step 6: 확인**
  - `npx tsc --noEmit -p tsconfig.app.json` → 오류 0
  - `npx vitest run` → 전체 PASS
  - `npm run build` → 성공
- [ ] **Step 7: 커밋** — `git commit -m "문항 선택 화면: 축·분야 필터, 구성 요약, 비활성 숨김, 바뀐 것만 저장"`

---

### Task 7: 시험 관리 화면 — 등급 기본값 비움, 구성 보기

**Files:**
- Modify: `src/pages/admin/ExamManagePage.tsx`
- Create: `src/components/exam/ExamCompositionButton.tsx`
- Test: `src/test/examCompositionButton.test.tsx`

**Interfaces:**
- Consumes: Task 2, Task 5
- Produces: `export default function ExamCompositionButton(props: { examId: string }): JSX.Element` — 작은 버튼 `구성`. 누르면 팝오버(또는 다이얼로그)를 연다. 그때 `exam_questions(question_id, order_num)`을 `exam_id`로 읽고, `questions`를 `QUESTION_SELECT_CLASSIFIED`로 `in('id', …)` 읽어 `CompositionSummaryPanel`을 읽기 전용으로 보여 준다. 읽는 중에는 `불러오는 중…`.

- [ ] **Step 1: 실패하는 테스트 작성** — `vi.mock('@/integrations/supabase/client', …)`로 `from('exam_questions')`·`from('questions')` 체인을 흉내 낸다(`src/test/agentTaskFiles.test.tsx`의 mock 방식 참고).
  - 버튼을 누르면 `구성 요약 — 1문항 · 10점`이 보인다.
  - 문항이 0개인 시험이면 `문항을 고르면 구성이 보입니다`가 보인다.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/examCompositionButton.test.tsx` → FAIL
- [ ] **Step 3: `ExamCompositionButton` 구현**, 시험 목록 각 행의 동작 버튼 옆에 둔다.
- [ ] **Step 4: 등급 기본값 비움**
  - 새 시험 기본값(`setEditExam({... grade: 'green' ...})`)을 `grade: null`로 바꾼다.
  - 등급 `Select`의 값은 `editExam.grade ?? 'none'`으로 하고, 첫 항목 `<SelectItem value="none">선택 안 함</SelectItem>`을 넣는다. `'none'`을 고르면 `null`로 저장한다.
  - 저장 페이로드는 `grade: editExam.grade || null`이다.
  - 기존 옵션 그린·블루·블랙·전문인재는 그대로 둔다.
- [ ] **Step 5: 통과 확인**
  - 새 테스트 PASS
  - `npx tsc --noEmit -p tsconfig.app.json` 오류 0
- [ ] **Step 6: 커밋** — `git commit -m "시험 관리: 등급 기본값 비움, 시험별 구성 보기"`

---

### Task 8: 분류 저장 헬퍼 + 문항 편집 개편 (저장 오류 수정 포함)

지금 문항 편집(`QuestionEditDialog.handleSave`)은 `questions`에 없는 옛 열(`category`·`grade`·`max_score`·`tags`·`options`…)을 그대로 보내서 수정·추가가 모두 실패한다. 새 문항에는 `org_id`·`visibility`도 빠져 있다. 이 태스크에서 DB 형태로 저장하도록 고친다.

**Files:**
- Create: `src/lib/questionClassification.ts`
- Modify: `src/components/question-bank/QuestionEditDialog.tsx`, `src/pages/admin/QuestionBankPage.tsx`(`defaultNewQuestion`, `normalizeQuestion`, 편집 다이얼로그에 `orgId` 전달)
- Test: `src/test/questionClassification.test.ts`

**Interfaces:**
- Consumes: Task 1 `CompetencyCode`, `Sector`, `JudgmentPoint`, `isCompetencyCode`, `sectorFromInput`, `COMPETENCY_LABELS`, `primaryAxis`, `AXIS_LABELS`; 기존 `TrapType`·`TRAP_TYPES`(`supabase/functions/_shared/judgmentTraps.ts`)
- Produces (`src/lib/questionClassification.ts`):
  - `interface EditorQuestion { id?: string; code?: string | null; type: string; content: string; difficulty: 'easy'|'medium'|'hard'; max_score: number; options?: unknown; correct_answer?: string | null; submission_slots?: unknown; allow_file_upload?: boolean; tags?: string[]; attachments?: unknown[]; competencyCodes: CompetencyCode[]; sector: Sector }`
  - `validateClassification(q: { competencyCodes: unknown[]; sector: unknown }): string | null` — 역량이 하나도 없으면 `'주 역량을 고르세요'`, 분야가 무효면 `'분야를 고르세요'`, 아니면 `null`
  - `classificationMeta(input: { sector?: unknown; tags?: unknown; trap_types?: unknown; judgment_points?: unknown; card?: unknown }): { sector: Sector; trap_types?: TrapType[]; judgment_points?: JudgmentPoint[]; card?: string }` — 유효한 값만 담는다. 함정 유형은 `_shared/judgmentTraps.ts`의 `TRAP_TYPES` 키로 판정
  - `buildQuestionWrite(q: EditorQuestion, existingAnswerKey: Record<string, unknown> | null): { code: string | null; type: string; content: string; difficulty: 'easy'|'medium'|'hard'; points: number; attachments: unknown[]; answer_key: Record<string, unknown> }`
    - `answer_key` = 기존 키 전부(옛 `category`·`grade` 포함, 지우지 않음) + `options`(객관식일 때만, 아니면 `null`), `correct_answer`(단답형일 때만), `submission_slots`, `allow_file_upload`, `tags`
    - `meta`는 기존 `meta`에 `sector`를 덮어쓴다(`trap_types`·`axis`·`workspace_group` 등 다른 키는 유지)
  - `syncQuestionCompetencies(client: SupabaseClient, questionId: string, codes: CompetencyCode[]): Promise<{ error: string | null }>`
    - `competencies`에서 프레임워크 `ai-competency-6`의 `code in codes`인 `id`를 찾는다
    - 이 문항의 다른 역량 연결은 지운다
    - 나머지를 `upsert`(`onConflict: 'question_id,competency_id'`)한다. 가중치는 첫 코드 `1`, 나머지 `0.5`

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, expect, it, vi } from 'vitest';
import { buildQuestionWrite, classificationMeta, validateClassification, syncQuestionCompetencies } from '@/lib/questionClassification';

const base = { type: 'multiple_choice', content: '지문', difficulty: 'easy' as const, max_score: 10,
  options: [{ id: 'a', text: '보기', is_correct: true }], correct_answer: 'x', tags: ['민간'],
  competencyCodes: ['CAP.E' as const], sector: 'private' as const };

describe('buildQuestionWrite', () => {
  it('DB 형태로 접고 기존 meta·옛 칸을 지키며 분야를 덮어쓴다', () => {
    const w = buildQuestionWrite(base, { category: '데이터분석', meta: { sector: 'common', trap_types: ['overclaim'] } });
    expect(w).toMatchObject({ type: 'multiple_choice', points: 10, difficulty: 'easy' });
    expect(w.answer_key).toMatchObject({ category: '데이터분석', tags: ['민간'], correct_answer: null,
      meta: { sector: 'private', trap_types: ['overclaim'] } });
    expect(w.answer_key.options).toEqual(base.options);
    expect(w).not.toHaveProperty('max_score');
    expect(w).not.toHaveProperty('category');
  });
  it('단답형이 아니면 correct_answer 는 null, 객관식이 아니면 options 는 null', () => {
    const w = buildQuestionWrite({ ...base, type: 'essay' }, null);
    expect(w.answer_key.options).toBeNull();
    expect(w.answer_key.correct_answer).toBeNull();
  });
});

it('validateClassification', () => {
  expect(validateClassification({ competencyCodes: [], sector: 'common' })).toBe('주 역량을 고르세요');
  expect(validateClassification({ competencyCodes: ['CAP.A'], sector: 'edu' })).toBe('분야를 고르세요');
  expect(validateClassification({ competencyCodes: ['CAP.A'], sector: 'common' })).toBeNull();
});

it('classificationMeta 는 유효한 값만', () => {
  expect(classificationMeta({ tags: ['공공'], trap_types: ['overclaim', 'nope'], judgment_points: ['stop_scope', 'zz'], card: 'IMP-1' }))
    .toEqual({ sector: 'public', trap_types: ['overclaim'], judgment_points: ['stop_scope'], card: 'IMP-1' });
  expect(classificationMeta({})).toEqual({ sector: 'common' });
});

it('syncQuestionCompetencies: 다른 연결은 지우고 가중치 1·0.5 로 upsert', async () => {
  const calls: unknown[] = [];
  const client = fakeClient(calls, [{ id: 'c-e', code: 'CAP.E' }, { id: 'c-f', code: 'CAP.F' }]);
  const r = await syncQuestionCompetencies(client as never, 'q1', ['CAP.E', 'CAP.F']);
  expect(r.error).toBeNull();
  expect(calls).toContainEqual(['upsert', [
    { question_id: 'q1', competency_id: 'c-e', weight: 1 },
    { question_id: 'q1', competency_id: 'c-f', weight: 0.5 },
  ]]);
});
```

  `fakeClient`는 테스트 파일 안에 둔다. `from(table)` 체인(`select`/`eq`/`in`/`not`/`delete`/`upsert`)을 기록하고, `competencies` 조회에는 주어진 행을 돌려준다.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/questionClassification.test.ts` → FAIL
- [ ] **Step 3: `questionClassification.ts` 구현** — 위 Interfaces대로.
- [ ] **Step 4: 편집 화면 개편** (`QuestionEditDialog.tsx`)
  - 등급·카테고리 `Select`를 없앤다. 그 자리에 다음을 넣는다.
    - `주 역량`(7개, `코드 — 라벨`)
    - `보조 역량`(`없음` + 7개, 주 역량과 같은 값은 고를 수 없음)
    - `분야`(공통·공공·민간)
    - 그 아래 읽기 전용 한 줄 `축: {AXIS_LABELS[primaryAxis(meta.axis, codes)] ?? '미분류'}`
  - 난이도 표기는 이미 하·중·상이다.
  - 초기값은 `editQ.competencyCodes`(Step 5에서 채움), `editQ.sector ?? 'common'`이다.
  - `handleSave`
    1. `validateClassification` 실패 시 토스트 후 멈춘다
    2. `buildQuestionWrite(editQ, editQ.answer_key ?? null)`로 행을 만든다
    3. 수정은 `.update(row).eq('id', editQ.id)`
    4. 추가는 `.insert({ ...row, org_id: orgId, visibility: 'org', created_by: user?.id ?? null }).select('id').single()`
    5. 그 뒤 `syncQuestionCompetencies`
    6. 변경 이력(`diffChanges`)의 키는 `['code','content','difficulty','type','points','answer_key','attachments']`로 바꾼다
  - props에 `orgId: string | null`을 더한다.
- [ ] **Step 5: 문제은행 화면 연결** (`QuestionBankPage.tsx`)
  - 조회를 `'*, question_competencies(weight, competencies(name, code))'`로 바꾼다.
  - `normalizeQuestion`이 `competencyCodes`(가중치 내림차순 코드 배열, `isCompetencyCode`만)와 `sector`(`parseSector(meta.sector)`)를 채운다.
  - `defaultNewQuestion`에서 `category`·`grade`를 빼고 `competencyCodes: []`, `sector: 'common'`을 넣는다.
  - `<QuestionEditDialog orgId={activeOrgId} …/>`
- [ ] **Step 6: 확인**
  - Step 1 테스트 PASS
  - `npx tsc --noEmit -p tsconfig.app.json` 오류 0
  - `npx vitest run` 전체 PASS
- [ ] **Step 7: 커밋** — `git commit -m "문항 편집: 6대 역량·분야 입력, DB 형태로 저장(저장 실패 수정)"`

---

### Task 9: 업로드 경로 — JSON·엑셀·세트, 템플릿과 AI 프롬프트

**Files:**
- Modify: `src/lib/questionSetUpload.ts`, `src/lib/questionBulkUpload.ts`, `supabase/functions/_shared/questionShape.ts`(`toDbQuestion`), `src/components/question-bank/SetManageSection.tsx`, `src/pages/admin/QuestionBankPage.tsx`(엑셀 `toRow`, `SET_JSON_TEMPLATE`, `JSON_PROMPT`)
- Test: `src/test/questionUploadClassification.test.ts`

**Interfaces:**
- Consumes: Task 1 `COMPETENCY_CODES`, Task 8 `classificationMeta`·`syncQuestionCompetencies`
- Produces:
  - JSON 문항 스키마(`questionSchema`)에 선택 필드를 더한다
    - `competency: z.array(z.enum(COMPETENCY_CODES)).max(3).optional()`
    - `sector: z.enum(['common','public','private']).optional()`
    - `trap_types: z.array(z.string()).optional()` (모르는 값은 `classificationMeta`가 버림)
    - `judgment_points: z.array(z.enum([...5종])).optional()`
    - `card: z.string().max(40).optional()`
    - 옛 `category`·`grade`는 계속 받는다
  - `commitPayload`가 넣는 각 문항의 `answer_key.meta` = `classificationMeta(q)`. 문항 insert가 끝나면 `competency`가 있는 문항마다 `syncQuestionCompetencies`
  - `dryRun` 보고서에 경고 한 줄 `역량 미지정 {n}문항 — 구성 요약에서 미분류로 보입니다`를 더한다(막지 않음). 기존 경고 목록 필드에 넣는다
  - `toDbQuestion(q, orgId, createdBy)`의 `answer_key`에 `meta: classificationMeta(q)`를 더한다. `SetManageSection`은 insert 결과 id 순서대로 `q.competency`를 `syncQuestionCompetencies`한다
  - 엑셀: 템플릿과 파서에 `역량`(쉼표로 구분한 코드)·`분야`(공통/공공/민간) 열을 더한다. `ParsedQuestion`에 `competencyCodes: CompetencyCode[]`, `sector: Sector`를 더한다. 모르는 역량 코드는 기존 `_warnings`에 `행 {n}: 알 수 없는 역량 코드 {code}`로 남기고 버린다. `QuestionBankPage`의 `toRow`는 `answer_key.meta = { sector }`를 넣고, insert/update 뒤 `syncQuestionCompetencies`
  - `SET_JSON_TEMPLATE`의 문항 예시에서 `category`·`grade`를 빼고 `"competency": ["CAP.E"], "sector": "private"`를 넣는다
  - `JSON_PROMPT`에서 `[category]`·`[grade]` 두 줄을 빼고 아래 두 줄을 넣는다
    - `[competency] CAP.A 자기주도 과업완수 | CAP.B 과업 구조화 | CAP.C 업무 자동화 | CAP.D 산출물 재현·변환 | CAP.E 비판적 검증 | CAP.F 전략기획·커뮤니케이션 | LIT AI 리터러시 — 문항마다 1~3개, 첫 번째가 주 역량`
    - `[sector] common(공통) | public(공공) | private(민간)`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `parseJson`이 `competency: ['CAP.E'], sector: 'public'`인 문항을 받아들인다.
  - `parseJson`이 `competency: ['CAP.G']`를 거절한다(`error`가 있음).
  - `tags: ['공공']`만 있는 옛 문항이 통과하고, `classificationMeta(q).sector === 'public'`이다.
  - `toDbQuestion({ ...q, sector: 'private' }, 'org1', null).answer_key.meta`가 `{ sector: 'private' }`다.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/questionUploadClassification.test.ts` → FAIL
- [ ] **Step 3: 구현** — 위 Interfaces대로 다섯 파일.
- [ ] **Step 4: 확인**
  - 새 테스트 PASS
  - `npx tsc --noEmit -p tsconfig.app.json` 오류 0
  - `npx vitest run` 전체 PASS
- [ ] **Step 5: 커밋** — `git commit -m "업로드 경로: 6대 역량·분야를 받아 표준 분류로 저장, 템플릿·AI 프롬프트 갱신"`

---

### Task 10: 문제은행 목록 — 태그·필터·비활성

**Files:**
- Modify: `src/lib/questionTags.ts`, `src/pages/admin/QuestionBankPage.tsx`
- Test: `src/test/questionTags.test.ts` (기존 파일 수정)

**Interfaces:**
- Consumes: Task 1 `primaryAxis`·`AXIS_LABELS`
- Produces: `deriveMetaTags(answerKey: unknown, competencyNames: string[] = [], competencyCodes: string[] = []): string[]`
  - 순서: 분야 → 도구 요건 → 축 라벨 → 직무 → 역량명
  - 축 라벨은 `primaryAxis(meta.axis, competencyCodes.map(code => ({ code })))`가 있을 때만 넣는다
  - `meta.level`은 **더 이상 넣지 않는다**

- [ ] **Step 1: 테스트 수정(실패하게)** — `src/test/questionTags.test.ts`
  - 첫 케이스를 `deriveMetaTags(ak, ['자기주도 과업완수 역량'], ['CAP.A'])` → `['공통', '코드실행', '과업 완수', '자기주도 과업완수 역량']`로 바꾼다
  - 두 번째 케이스("레벨…넣는다")를 "레벨은 넣지 않고 직무는 넣는다"로 바꾸고 → `['공공', '채팅형', '인사']`
  - 케이스 추가: `{ meta: { axis: '개선 기획' } }` → `['개선 기획']`
- [ ] **Step 2: 실패 확인** — `npx vitest run src/test/questionTags.test.ts` → FAIL
- [ ] **Step 3: `deriveMetaTags` 수정**
- [ ] **Step 4: 문제은행 화면** (`QuestionBankPage.tsx`)
  - `normalizeQuestion`이 `deriveMetaTags(ak, names, codes)`로 부른다.
  - 등급·카테고리 필터를 Task 6과 같은 축·분야 필터로 바꾼다.
  - `useAuth().isPlatformAdmin`이 아니면 `visibility === 'platform' && is_active === false`인 문항을 목록에서 뺀다.
  - 비활성 문항(조직 자기 문항, 또는 플랫폼 관리자가 보는 공용 문항)에는 `비활성` 배지를 붙인다.
- [ ] **Step 5: 확인**
  - 수정한 테스트 PASS
  - `npx tsc --noEmit -p tsconfig.app.json` 오류 0
  - `npx vitest run` 전체 PASS
- [ ] **Step 6: 커밋** — `git commit -m "문제은행 목록: 축 태그, 등급 태그 제거, 축·분야 필터, 비활성 숨김"`

---

### Task 11: 문서와 마무리 검증

**Files:**
- Modify: `docs/COMPETENCY_FRAMEWORK.md`(§1 표 아래), `docs/ROADMAP.md`

- [ ] **Step 1: 역량체계 문서** — §1 표 아래에 한 단락을 더한다: "수준은 문항 태그가 아니다(2026-12-21 결정). 문항은 난이도(하·중·상)로만 나누고, 등급은 시험을 만들 때 관리자가 고른다(기본 비움). 이 표는 문항을 설계할 때 다룰 범위(개인 업무·팀·조직)를 정하는 참고다." 같은 문서 §2의 "축은 문항 은행의 빈칸을 찾는 지도로 쓴다" 뒤에 "축은 저장하지 않고 6대 역량에서 도출한다(`_shared/questionTaxonomy.ts`)."를 붙인다.
- [ ] **Step 2: 로드맵** — `docs/ROADMAP.md`에 "문제은행 1단계: 태그 정리·구성 요약 (2026-12)" 절을 더한다. 내용은 네 가지다.
  - 무엇이 바뀌었나: 표준 분류, 축·분야 필터, 구성 요약, 비활성 가드 0054, 시험 등급 기본 비움, 문항 편집 저장 오류 수정
  - 남은 것: 설계 §7의 2~4단계
  - 설계·계획 문서 경로
- [ ] **Step 3: 전체 검증**
  - `npx tsc --noEmit -p tsconfig.app.json` → 오류 0
  - `npx vitest run` → 전체 PASS
  - `npm run build` → 성공
  - `./scripts/db-test.sh`(로컬 DB, 0054 포함) → 모든 블록 통과
- [ ] **Step 4: 화면 확인** — 개발 서버에서 플랫폼 관리자 계정과 조직 관리자 계정으로 각각 다음을 확인한다.
  - 문항 선택 화면: 축·분야 필터와 구성 요약이 보인다.
  - 비활성 문항: 조직 관리자에게는 숨겨진다.
  - 문항 편집: 저장이 성공한다.
  - 시험 만들기: 등급 기본값이 "선택 안 함"이다.
  - 운영 데이터를 바꾸지 않도록 브랜치 미리보기(Workers 미리보기)나 로컬에서 확인한다.
- [ ] **Step 5: 커밋** — `git commit -m "문서: 수준은 문항 태그가 아님, 로드맵 갱신"`
