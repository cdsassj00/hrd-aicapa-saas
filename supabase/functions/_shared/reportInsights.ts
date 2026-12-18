// 응시자 리포트 심화 분석 — "사고 과정 프로필" + "면접 질문 가이드".
//
// 채점이 "얼마나 잘했나"라면, 이 분석은 "어떻게 일했나"와 "면접에서 무엇을 물어 확인할까"다.
//   1) 사고 과정 프로필: 응시자가 AI 에게 한 지시를 턴마다 행동 태그(문제 정의·검증·수정 …)로 분류하고
//      횟수·흐름을 보여 준다. 태그 정의는 아래 BEHAVIORS 하나로 고정해 리포트·통계가 같은 말을 쓴다.
//   2) 면접 질문 가이드: 약한 역량과 실제 기록(대화·답안)을 근거로 응시자별 질문 3~5개.
//      근거 없는 일반 질문("AI 를 어떻게 쓰나요?")은 만들지 않는다 — 기록의 특정 장면을 짚는다.
//
// Deno(엣지 함수)·Vite(리포트 화면) 양쪽에서 import 하므로 외부 의존성 없는 순수 TS(설계문서 §8).

import type { AgentEvent } from "./workGrading.ts";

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
  answerExcerpt?: string | null;
  /** 문항에 심어 둔 함정(answer_key.planted_errors) — 놓쳤는지가 가장 날카로운 면접 질문이 된다 */
  traps?: string | null;
}

/** 근거가 붙은 한 줄 평가 — 어느 턴(또는 문항)에서 보였는지 짚는다 */
export interface EvidenceNote { text: string; competency: string; turn: number | null }

/** 결정적 장면 — 과정 다시 보기에서 짚을 순간 */
export interface KeyMoment { turn: number; tag: BehaviorKey; note: string }

export interface InterviewQuestion {
  question: string;
  /** 이 질문으로 확인하려는 것 */
  intent: string;
  /** 질문의 근거가 된 기록(대화 턴·답안·점수) */
  evidence: string;
  competency: string;
  /** 좋은 답에서 들려야 할 신호 */
  listen_for: string[];
  follow_up: string;
}

export interface ReportInsights {
  version: 1;
  turn_tags: { turn: number; tags: BehaviorKey[] }[];
  turn_count: number;
  process_summary: string;
  key_moments: KeyMoment[];
  strengths: EvidenceNote[];
  risks: EvidenceNote[];
  interview_questions: InterviewQuestion[];
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

export function buildInsightMessages(input: {
  examTitle: string;
  items: InsightItem[];
  turns: UserTurn[];
  /** 대화·실행 전체 기록(summarizeEvents 결과) */
  transcript: string;
}) {
  const behaviorList = BEHAVIORS.map((b) => `- ${b.key} (${b.label}): ${b.desc}`).join("\n");
  const items = input.items
    .map((q) => {
      const score = q.score == null ? "미채점" : `${q.score}/${q.points}점`;
      return [
        `${q.order}. [${q.type}] ${q.title} — ${score}${q.competencies.length ? ` · 역량: ${q.competencies.join(", ")}` : ""}`,
        q.feedback ? `   채점 의견: ${clip(q.feedback, 500)}` : "",
        q.answerExcerpt ? `   답안 일부: ${clip(q.answerExcerpt, 500)}` : "",
        q.traps ? `   심어 둔 함정(응시자가 알아채야 했던 것): ${clip(q.traps, 600)}` : "",
      ].filter(Boolean).join("\n");
    })
    .join("\n");
  const turns = input.turns.length
    ? input.turns.map((t) => `턴 ${t.turn}: ${clip(t.text, 600)}`).join("\n")
    : "(AI 작업 공간을 쓰지 않음)";

  const system =
    "당신은 AI 활용 역량평가의 분석관입니다. 응시자의 문항별 결과와 AI 와 협업한 과정 기록을 읽고, " +
    "(1) 응시자 지시를 턴마다 행동 태그로 분류하고 (2) 일하는 방식을 요약하며 (3) 채용 면접관이 쓸 질문을 만듭니다. " +
    "원칙: 기록에 있는 것만 말한다. 추측하지 않는다. 면접 질문은 반드시 기록의 특정 장면(턴 번호·문항 번호·점수)을 근거로 하고, " +
    "누구에게나 할 수 있는 일반 질문은 만들지 않는다. 점수가 낮은 역량, 검증 없이 받아들인 수치, 놓친 함정을 우선 확인한다. " +
    "좋은 면접 질문의 예: '대상의 72%가 기존 구매자라면 광고의 실제 기여는 얼마라고 보셨나요?'처럼 기록의 숫자·장면을 그대로 짚는다. " +
    "질문은 응시자를 비난하지 않는 중립적인 말투로 쓴다. 반드시 JSON 만 출력한다.";

  const user = `[시험] ${input.examTitle}

[문항별 결과]
${items || "(문항 없음)"}

[응시자가 AI 에게 한 지시 — 턴 번호]
${turns}

[전체 과정 기록 — 응시자·AI 대화와 실행]
${clip(input.transcript, 24_000)}

[행동 태그 — 이 키만 쓴다. 한 턴에 1~3개]
${behaviorList}

다음 JSON 으로만 답하세요. turn_tags 에는 위 모든 턴을 빠짐없이 넣습니다(턴이 없으면 빈 배열).
{"turn_tags":[{"turn":1,"tags":["define","instruct"]}],
 "process_summary":"일하는 방식 요약 2~3문장(구체적 장면 포함)",
 "key_moments":[{"turn":3,"tag":"verify","note":"그 턴에서 한 일과 의미 한 문장"}],
 "strengths":[{"text":"강점 한 문장(근거 포함)","competency":"관련 역량","turn":9}],
 "risks":[{"text":"확인이 필요한 점 한 문장(근거 포함)","competency":"관련 역량","turn":3}],
 "interview_questions":[{"question":"면접 질문","intent":"확인하려는 것","evidence":"근거가 된 기록(턴·문항 번호 포함)","competency":"관련 역량","listen_for":["좋은 답의 신호 2~3개"],"follow_up":"꼬리 질문"}]}
key_moments 는 2~6개(판단이 바뀌거나 AI 안을 반박·검증한 순간 우선), strengths·risks 는 각 1~3개입니다.
턴과 무관한 근거(문항 답안)면 turn 은 null 로 둡니다. interview_questions 는 3~5개입니다.`;

  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}

const str = (v: unknown, n: number) => clip(String(v ?? "").trim(), n);
const strList = (v: unknown, max: number, n: number) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, n)).filter(Boolean).slice(0, max);

/** 모델 응답 → 검증·정리된 분석. 모르는 태그·범위 밖 턴은 버리고, 질문은 필수 칸이 있는 것만 5개까지 */
export function parseInsights(raw: string, turnCount: number): ReportInsights {
  let o: Record<string, unknown>;
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    o = JSON.parse(m ? m[0] : raw);
  } catch {
    throw new Error("분석 결과를 해석하지 못했습니다.");
  }
  const tagMap = new Map<number, BehaviorKey[]>();
  for (const t of Array.isArray(o.turn_tags) ? o.turn_tags : []) {
    const turn = Number((t as Record<string, unknown>)?.turn);
    if (!Number.isInteger(turn) || turn < 1 || turn > turnCount) continue;
    const tags = (Array.isArray((t as Record<string, unknown>).tags) ? (t as Record<string, unknown>).tags as unknown[] : [])
      .map(String).filter((k) => KEYS.has(k)) as BehaviorKey[];
    if (tags.length) tagMap.set(turn, [...new Set(tags)].slice(0, 3));
  }
  const questions = (Array.isArray(o.interview_questions) ? o.interview_questions : [])
    .map((q) => q as Record<string, unknown>)
    .map((q) => ({
      question: str(q.question, 300),
      intent: str(q.intent, 200),
      evidence: str(q.evidence, 300),
      competency: str(q.competency, 40),
      listen_for: strList(q.listen_for, 4, 120),
      follow_up: str(q.follow_up, 200),
    }))
    .filter((q) => q.question && q.evidence)
    .slice(0, 5);
  if (!questions.length) throw new Error("면접 질문을 만들지 못했습니다.");
  const turnOrNull = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= turnCount ? n : null;
  };
  const notes = (v: unknown): EvidenceNote[] =>
    (Array.isArray(v) ? v : [])
      .map((x) => (typeof x === "string" ? { text: x } : (x as Record<string, unknown>)))
      .map((x) => ({ text: str(x?.text, 240), competency: str(x?.competency, 40), turn: turnOrNull(x?.turn) }))
      .filter((x) => x.text)
      .slice(0, 3);
  const moments: KeyMoment[] = (Array.isArray(o.key_moments) ? o.key_moments : [])
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({ turn: turnOrNull(x?.turn), tag: String(x?.tag ?? ""), note: str(x?.note, 200) }))
    .filter((x): x is KeyMoment => x.turn != null && KEYS.has(x.tag) && !!x.note)
    .sort((a, b) => a.turn - b.turn)
    .slice(0, 6);
  return {
    version: 1,
    turn_tags: [...tagMap.entries()].sort((a, b) => a[0] - b[0]).map(([turn, tags]) => ({ turn, tags })),
    turn_count: turnCount,
    process_summary: str(o.process_summary, 600),
    key_moments: moments,
    strengths: notes(o.strengths),
    risks: notes(o.risks),
    interview_questions: questions,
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
