// 응시자 리포트 심화 분석 — 과정 역량 판정 · 구조화 면접 가이드 · 사고 과정 프로필.
//
// 채점(문항 점수)이 "얼마나 맞혔나"라면, 이 분석은 세 가지를 더한다.
//   1) 과정 역량 판정: 6대 역량을 기준표(competencyRubric.ts, 행동 기준 4단계)로 판정한다.
//      관찰 지점은 대화·실행·결과물·답안이고, 판정마다 근거(턴 번호·파일·답안 인용)가 붙는다.
//   2) 구조화 면접 가이드: 면접관이 결과물을 앞에 두고 파고드는 질문. AI 사용법을 묻는 면접이 아니다.
//      ① 결과물 소유권 확인(AI 없이 자기 결과물을 설명할 수 있는가) → ② 결과물 심층(근거·가정·대안)
//      → ③ 판단·트레이드오프 → ④ 현업 전이 → ⑤ AI 협업 성찰(최대 1개). 질문마다 답변 평가 기준(우수·보통·미흡)과 꼬리 질문.
//   3) 사고 과정 프로필: 응시자 지시를 턴마다 행동 태그로 나눠 흐름을 보인다.
//
// Deno(엣지 함수)·Vite(리포트 화면) 양쪽에서 import 하므로 외부 의존성 없는 순수 TS(설계문서 §8).

import type { AgentEvent } from "./workGrading.ts";
import {
  COMPETENCY_CODES, type CompetencyCode, type Level, type ObservationSource, rubricForPrompt,
} from "./competencyRubric.ts";

export type BehaviorKey =
  | "define" | "explore" | "decompose" | "instruct" | "verify" | "revise" | "judge" | "synthesize" | "delegate";

export interface BehaviorDef { key: BehaviorKey; label: string; desc: string; caution?: boolean }

/** 행동 태그 정의 — 리포트 범례와 분석 지시문이 같은 목록을 쓴다 */
export const BEHAVIORS: BehaviorDef[] = [
  { key: "define", label: "문제 정의", desc: "과제의 목표·범위·조건을 스스로 정리하거나 AI 에게 분명히 밝힌다" },
  { key: "explore", label: "자료 탐색", desc: "바로 답을 요구하지 않고 데이터·자료의 구조와 상태부터 살펴보게 한다" },
  { key: "decompose", label: "단계 분해", desc: "일을 작은 단계로 나눠 순서대로 시킨다" },
  { key: "instruct", label: "구체 지시", desc: "형식·기준·제약·예시를 구체적으로 준다" },
  { key: "verify", label: "검증", desc: "AI 결과를 확인·검산하거나 근거·출처를 요구한다" },
  { key: "revise", label: "수정 요청", desc: "틀리거나 부족한 점을 짚어 고치게 한다" },
  { key: "judge", label: "판단·결정", desc: "여러 안을 비교해 고르거나 자기 판단과 이유를 밝힌다" },
  { key: "synthesize", label: "정리·종합", desc: "결과를 보고서·결론·제출물로 묶는다" },
  { key: "delegate", label: "통째 위임", desc: "맥락·기준 없이 과제 전체를 그대로 맡긴다", caution: true },
];
const KEYS = new Set<string>(BEHAVIORS.map((b) => b.key));

/** 면접 질문 유형 — 순서대로 진행한다 */
export const QUESTION_TYPES = [
  { key: "ownership", label: "결과물 소유권 확인", desc: "AI 없이 자기 결과물의 결론과 수치가 어떻게 나왔는지 설명할 수 있는가" },
  { key: "deep_dive", label: "결과물 심층", desc: "결과물의 특정 결론·수치·가정을 짚어 근거와 다른 해석 가능성을 묻는다" },
  { key: "tradeoff", label: "판단·트레이드오프", desc: "택한 안과 버린 안, 포기한 것과 위험을 묻는다" },
  { key: "transfer", label: "현업 전이", desc: "조건이 바뀌거나 실제 조직에 적용할 때 무엇을 어떻게 바꿀지 묻는다" },
  { key: "ai_reflection", label: "AI 협업 성찰", desc: "AI 결과를 믿거나 의심한 결정적 순간과 그 판단 근거" },
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number]["key"];
const QTYPES = new Set<string>(QUESTION_TYPES.map((q) => q.key));

export interface UserTurn { turn: number; seq: number; text: string }

/** 과정 기록에서 응시자 지시만 순서대로 뽑는다(턴 번호는 1부터) */
export function userTurns(events: AgentEvent[]): UserTurn[] {
  return events
    .filter((e) => e.role === "user" && e.kind === "message")
    .map((e) => ({ seq: e.seq, text: String((e.content ?? {}).text ?? "").trim() }))
    .filter((t) => t.text.length > 0)
    .sort((a, b) => a.seq - b.seq)
    .map((t, i) => ({ turn: i + 1, seq: t.seq, text: t.text }));
}

export interface InsightItem {
  order: number;
  title: string;
  type: string;
  score: number | null;
  points: number;
  competencies: string[];
  feedback?: string | null;
  /** 응시자가 쓴 답안(서술·실무형은 이것 자체가 결과물이다) */
  answerText?: string | null;
  /** 문항에 심어 둔 함정(answer_key.planted_errors) — 놓쳤는지가 날카로운 면접 질문이 된다 */
  traps?: string | null;
}

/** 제출한 결과물 파일(텍스트로 읽은 본문) */
export interface DeliverableFile { name: string; text: string }

export interface Evidence { source: ObservationSource; ref: string; text: string }

export interface CompetencyJudgment {
  code: CompetencyCode;
  level: Level;
  /** 이 수준으로 본 이유 — 기준표 문구와 관찰을 잇는 한두 문장 */
  rationale: string;
  evidence: Evidence[];
}

export interface InterviewQuestion {
  type: QuestionType;
  competency: CompetencyCode | null;
  question: string;
  /** 왜 묻는가 — 결과물·기록의 어느 부분 때문인지 */
  why: string;
  probes: string[];
  rubric: { strong: string; adequate: string; weak: string };
}

/** 근거가 붙은 한 줄 평가 — 어느 턴(또는 결과물)에서 보였는지 짚는다 */
export interface EvidenceNote { text: string; competency: string; ref: string }

/** 결정적 장면 — 과정 다시 보기에서 짚을 순간 */
export interface KeyMoment { turn: number; tag: BehaviorKey; note: string }

export interface ReportInsights {
  version: 2;
  turn_tags: { turn: number; tags: BehaviorKey[] }[];
  turn_count: number;
  process_summary: string;
  key_moments: KeyMoment[];
  competency_judgments: CompetencyJudgment[];
  strengths: EvidenceNote[];
  risks: EvidenceNote[];
  interview: { goal: string; questions: InterviewQuestion[] };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

export function buildInsightMessages(input: {
  examTitle: string;
  items: InsightItem[];
  deliverables: DeliverableFile[];
  turns: UserTurn[];
  /** 대화·실행 전체 기록(summarizeEvents 결과) */
  transcript: string;
}) {
  const behaviorList = BEHAVIORS.map((b) => `- ${b.key} (${b.label}): ${b.desc}`).join("\n");
  const qtypeList = QUESTION_TYPES.map((q) => `- ${q.key} (${q.label}): ${q.desc}`).join("\n");
  const items = input.items
    .map((q) => {
      const score = q.score == null ? "미채점" : `${q.score}/${q.points}점`;
      return [
        `문항 ${q.order}. [${q.type}] ${q.title} — ${score}${q.competencies.length ? ` · 역량: ${q.competencies.join(", ")}` : ""}`,
        q.traps ? `   심어 둔 함정(응시자가 알아채야 했던 것): ${clip(q.traps, 600)}` : "",
        q.feedback ? `   채점 의견: ${clip(q.feedback, 500)}` : "",
        q.answerText ? `   응시자 답안:\n${clip(q.answerText, 2500)}` : "   응시자 답안: (없음)",
      ].filter(Boolean).join("\n");
    })
    .join("\n\n");
  const files = input.deliverables.length
    ? input.deliverables.map((f) => `### ${f.name}\n${clip(f.text, 6000)}`).join("\n\n")
    : "(제출 파일 없음 — 답안이 결과물이다)";
  const turns = input.turns.length
    ? input.turns.map((t) => `턴 ${t.turn}: ${clip(t.text, 600)}`).join("\n")
    : "(AI 작업 공간을 쓰지 않음)";

  const system =
    "당신은 채용 평가 전문가입니다. 응시자가 AI 와 협업해 과제를 푼 기록과 결과물을 읽고, " +
    "(1) 6대 역량을 주어진 행동 기준표로 판정하고 (2) 면접관이 결과물을 앞에 두고 쓸 구조화 면접 질문을 만들며 " +
    "(3) 응시자 지시를 턴마다 행동 태그로 분류합니다.\n" +
    "판정 원칙: 기준표의 수준 문장과 실제 관찰을 대조해 정한다. 근거(턴 번호·파일명·문항 번호)가 없으면 그 역량은 판정하지 않는다. " +
    "말로만 했다고 한 것은 인정하지 않고, 실행 기록이나 결과물로 확인되는 것만 인정한다.\n" +
    "면접 원칙: 이것은 'AI 를 어떻게 썼는지' 묻는 면접이 아니다. 결과물의 결론·수치·가정·판단을 짚어, 응시자가 그 결과물을 " +
    "스스로 이해하고 방어하고 현업에 옮길 수 있는지 확인하는 면접이다. 질문은 반드시 결과물이나 기록의 구체적 내용(숫자·문장·선택)을 인용한다. " +
    "누구에게나 할 수 있는 일반 질문, 예/아니오로 끝나는 질문, 정답을 알려 주는 유도 질문은 만들지 않는다. " +
    "첫 질문은 결과물 소유권 확인(ownership)이다. AI 협업 성찰(ai_reflection)은 최대 1개만 둔다. " +
    "판정이 낮거나 근거가 불충분한 역량, 놓친 함정을 우선 확인한다. 말투는 중립적으로 쓴다. 반드시 JSON 만 출력한다.";

  const user = `[시험] ${input.examTitle}

[문항별 결과와 답안]
${items || "(문항 없음)"}

[제출한 결과물 파일]
${files}

[응시자가 AI 에게 한 지시 — 턴 번호]
${turns}

[전체 과정 기록 — 응시자·AI 대화와 실행]
${clip(input.transcript, 20_000)}

[6대 역량 행동 기준표 — 이 기준으로 판정한다]
${rubricForPrompt()}

[행동 태그 — 이 키만 쓴다. 한 턴에 1~3개]
${behaviorList}

[면접 질문 유형 — 이 키만 쓴다]
${qtypeList}

다음 JSON 으로만 답하세요.
{"turn_tags":[{"turn":1,"tags":["explore","define"]}],
 "process_summary":"일하는 방식 요약 2~3문장(구체적 장면 포함)",
 "key_moments":[{"turn":3,"tag":"verify","note":"그 턴에서 한 일과 의미 한 문장"}],
 "competency_judgments":[{"code":"CAP.E","level":3,"rationale":"기준표 수준 문장과 관찰을 잇는 한두 문장",
   "evidence":[{"source":"대화|실행|결과물|답안","ref":"턴 3 또는 파일명 또는 문항 4","text":"관찰한 사실 한 문장"}]}],
 "strengths":[{"text":"강점 한 문장","competency":"CAP.B","ref":"턴 2 또는 결과물"}],
 "risks":[{"text":"면접에서 확인할 점 한 문장","competency":"CAP.E","ref":"summary.md"}],
 "interview":{"goal":"이 응시자 면접에서 확인할 핵심 1~2문장",
   "questions":[{"type":"ownership|deep_dive|tradeoff|transfer|ai_reflection","competency":"CAP.F",
     "question":"질문(결과물의 구체 내용을 인용)","why":"왜 묻는가 — 결과물·기록의 어느 부분 때문인지",
     "probes":["꼬리 질문 1","꼬리 질문 2"],
     "rubric":{"strong":"우수한 답변의 모습","adequate":"보통 답변의 모습","weak":"미흡한 답변의 신호"}}]}}
turn_tags 는 모든 턴을 빠짐없이(턴이 없으면 빈 배열). key_moments 2~6개, competency_judgments 는 근거가 있는 역량만(코드는 CAP.A~CAP.F),
strengths·risks 각 1~3개, interview.questions 는 5~6개(첫 질문은 ownership, ai_reflection 은 최대 1개)입니다.`;

  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

const str = (v: unknown, n: number) => clip(String(v ?? "").trim(), n);
const strList = (v: unknown, max: number, n: number) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, n)).filter(Boolean).slice(0, max);
const SOURCES = new Set<string>(["대화", "실행", "결과물", "답안"]);
const codeOrNull = (v: unknown): CompetencyCode | null => {
  const s = String(v ?? "").trim().toUpperCase();
  return COMPETENCY_CODES.has(s) ? (s as CompetencyCode) : null;
};

/** 모델 응답 → 검증·정리된 분석. 기준에 맞지 않는 항목은 버린다 */
export function parseInsights(raw: string, turnCount: number): ReportInsights {
  let o: Record<string, unknown>;
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    o = JSON.parse(m ? m[0] : raw);
  } catch {
    throw new Error("분석 결과를 해석하지 못했습니다.");
  }
  const rec = (x: unknown) => (x && typeof x === "object" ? x as Record<string, unknown> : {});
  const turnOrNull = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= turnCount ? n : null;
  };

  const tagMap = new Map<number, BehaviorKey[]>();
  for (const t of Array.isArray(o.turn_tags) ? o.turn_tags : []) {
    const turn = turnOrNull(rec(t).turn);
    if (turn == null) continue;
    const tags = (Array.isArray(rec(t).tags) ? rec(t).tags as unknown[] : []).map(String).filter((k) => KEYS.has(k)) as BehaviorKey[];
    if (tags.length) tagMap.set(turn, [...new Set(tags)].slice(0, 3));
  }

  // 역량 판정: 코드·수준이 맞고 근거가 하나 이상 있는 것만. 같은 역량이 두 번 오면 앞의 것
  const judgments: CompetencyJudgment[] = [];
  for (const j of Array.isArray(o.competency_judgments) ? o.competency_judgments : []) {
    const code = codeOrNull(rec(j).code);
    const level = Number(rec(j).level);
    if (!code || ![1, 2, 3, 4].includes(level) || judgments.some((x) => x.code === code)) continue;
    const evidence = (Array.isArray(rec(j).evidence) ? rec(j).evidence as unknown[] : [])
      .map(rec)
      .map((e) => ({ source: String(e.source ?? "") as ObservationSource, ref: str(e.ref, 60), text: str(e.text, 240) }))
      .filter((e) => SOURCES.has(e.source) && e.text)
      .slice(0, 3);
    if (!evidence.length) continue;
    judgments.push({ code, level: level as Level, rationale: str(rec(j).rationale, 300), evidence });
  }
  judgments.sort((a, b) => a.code.localeCompare(b.code));

  const iv = rec(o.interview);
  const questions: InterviewQuestion[] = (Array.isArray(iv.questions) ? iv.questions : [])
    .map(rec)
    .map((q) => ({
      type: (QTYPES.has(String(q.type)) ? String(q.type) : "deep_dive") as QuestionType,
      competency: codeOrNull(q.competency),
      question: str(q.question, 320),
      why: str(q.why, 260),
      probes: strList(q.probes, 3, 200),
      rubric: { strong: str(rec(q.rubric).strong, 240), adequate: str(rec(q.rubric).adequate, 240), weak: str(rec(q.rubric).weak, 240) },
    }))
    .filter((q) => q.question && q.why && q.rubric.strong && q.rubric.weak);
  // AI 협업 성찰은 하나만, 소유권 확인은 맨 앞으로
  let reflection = 0;
  const ordered = questions
    .filter((q) => q.type !== "ai_reflection" || reflection++ === 0)
    .sort((a, b) => Number(b.type === "ownership") - Number(a.type === "ownership"))
    .slice(0, 6);
  if (!ordered.length) throw new Error("면접 질문을 만들지 못했습니다.");

  const notes = (v: unknown): EvidenceNote[] =>
    (Array.isArray(v) ? v : [])
      .map((x) => (typeof x === "string" ? { text: x } : rec(x)))
      .map((x) => ({ text: str(x.text, 240), competency: codeOrNull(x.competency) ?? "", ref: str(x.ref, 60) }))
      .filter((x) => x.text)
      .slice(0, 3);
  const moments: KeyMoment[] = (Array.isArray(o.key_moments) ? o.key_moments : [])
    .map(rec)
    .map((x) => ({ turn: turnOrNull(x.turn), tag: String(x.tag ?? ""), note: str(x.note, 200) }))
    .filter((x): x is KeyMoment => x.turn != null && KEYS.has(x.tag) && !!x.note)
    .sort((a, b) => a.turn - b.turn)
    .slice(0, 6);

  return {
    version: 2,
    turn_tags: [...tagMap.entries()].sort((a, b) => a[0] - b[0]).map(([turn, tags]) => ({ turn, tags })),
    turn_count: turnCount,
    process_summary: str(o.process_summary, 600),
    key_moments: moments,
    competency_judgments: judgments,
    strengths: notes(o.strengths),
    risks: notes(o.risks),
    interview: { goal: str(iv.goal, 300), questions: ordered },
  };
}

export interface BehaviorProfile {
  counts: { key: BehaviorKey; label: string; count: number; caution?: boolean }[];
  /** 턴 순서대로 대표 태그(첫 태그) — 흐름 띠에 쓴다 */
  sequence: { turn: number; key: BehaviorKey | null }[];
  turnCount: number;
  /** 검증·수정이 들어간 턴 비율(0~100) */
  checkRate: number;
}

/** 태그 → 리포트에 그릴 프로필 */
export function behaviorProfile(ins: Pick<ReportInsights, "turn_tags" | "turn_count">): BehaviorProfile {
  const byTurn = new Map(ins.turn_tags.map((t) => [t.turn, t.tags]));
  const counts = BEHAVIORS.map((b) => ({
    key: b.key, label: b.label, caution: b.caution,
    count: ins.turn_tags.filter((t) => t.tags.includes(b.key)).length,
  }));
  const sequence = Array.from({ length: ins.turn_count }, (_, i) => ({ turn: i + 1, key: byTurn.get(i + 1)?.[0] ?? null }));
  const checked = ins.turn_tags.filter((t) => t.tags.some((k) => k === "verify" || k === "revise")).length;
  return {
    counts,
    sequence,
    turnCount: ins.turn_count,
    checkRate: ins.turn_count ? Math.round((checked / ins.turn_count) * 100) : 0,
  };
}
