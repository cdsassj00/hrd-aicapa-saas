// 실무형(작업형·파일 제출) 문항 플랫폼 내 AI 채점.
//
// 응시자는 시험 화면의 E2B 작업 공간에서 AI 에이전트와 함께 과제를 푼다.
// 채점관 AI 에게 세 가지 증거를 함께 준다:
//   1) 문항 채점 기준표(answer_key.slots: id·label·rubric·max_score, 심어 둔 오류 등)
//   2) 과정 기록(exam_agent_events: 응시자 지시 · 에이전트 답 · 실행 명령 · 결과)
//   3) 산출물(제출 파일 본문 — 텍스트 계열만, 나머지는 이름·크기)
// 항목별 점수와 근거를 JSON 으로 받아 배점 범위로 자른다. 관리자는 채점 화면에서 고칠 수 있다.
//
// Deno·Vite 양쪽에서 import 하므로 외부 의존성 없이 순수 TS 로 유지한다(설계문서 §8).

import type { ContentPart } from "./chatTypes.ts";
import { type TrapCheck, type TrapKey, trapsForGrader } from "./judgmentTraps.ts";

export interface RubricSlot {
  id: string;
  label: string;
  rubric?: string;
  max_score: number;
}

export interface AgentEvent {
  seq: number;
  role: string;
  kind: string;
  content: Record<string, unknown>;
}

export interface ArtifactEvidence {
  path: string;
  bytes: number | null;
  /** 텍스트로 읽은 본문(잘린 것). 바이너리면 undefined */
  text?: string;
  /** 이미지를 채점관에게 첨부했으면 true — 본문 대신 "첨부 이미지 n" 으로 표시 */
  imageIndex?: number;
  /** 어디서 왔나: E2B 작업 공간 제출(agent) / 제출 슬롯 업로드(slot) */
  source?: "agent" | "slot";
}

export interface GradingImage {
  path: string;
  dataUrl: string;
}

export interface WorkGradeResult {
  slot_scores: Record<string, number>;
  score: number;
  feedback: string;
}

const TEXT_EXT = /\.(csv|tsv|txt|md|markdown|json|py|ipynb|html?|css|js|ts|sql|xml|ya?ml|log)$/i;

/** 본문을 읽어 채점에 넣을 파일인가 */
export function isTextArtifact(path: string): boolean {
  return TEXT_EXT.test(path);
}

/** 기준표: answer_key.slots 가 있으면 그것, 없으면 문항 전체를 한 항목으로 */
export function rubricSlots(answerKey: unknown, maxScore: number): RubricSlot[] {
  const ak = (answerKey ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(ak.slots) ? ak.slots : [];
  const slots = raw
    .map((s: any, i: number) => ({
      id: String(s?.id ?? `s${i + 1}`),
      label: String(s?.label ?? `항목 ${i + 1}`),
      rubric: s?.rubric ? String(s.rubric) : undefined,
      max_score: Number(s?.max_score) || 0,
    }))
    .filter((s) => s.max_score > 0);
  if (slots.length) return slots;
  return [{ id: "overall", label: "과제 수행 전반", max_score: maxScore || 10 }];
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + `…(이하 ${s.length - n}자 생략)` : s);

/** 과정 기록을 사람이 읽는 대본으로. 너무 길면 앞뒤를 남기고 가운데를 줄인다 */
// 코드·실행 결과는 채점 근거의 핵심이라 넉넉히 보여 준다. 잘린 탓에 응시자가 감점되면 안 된다(E2E: "이하 3081자 생략"으로 감점).
export function summarizeEvents(events: AgentEvent[], budget = 40_000): string {
  const lines = events
    .slice()
    .sort((a, b) => a.seq - b.seq)
    .map((e) => {
      const c = e.content ?? {};
      if (e.kind === "message") return `[${e.role === "user" ? "응시자" : "AI"}] ${clip(String(c.text ?? ""), 1500)}`;
      if (e.kind === "tool_call") return `[실행 요청] ${String(c.tool ?? "")} ${clip(JSON.stringify(c.args ?? {}), 6000)}`;
      if (e.kind === "tool_result") return `[실행 결과] ${clip(JSON.stringify(c), 3000)}`;
      if (e.kind === "error") return `[실행 오류] ${clip(JSON.stringify(c), 1500)}`;
      if (e.kind === "file_write") return `[파일 생성] ${String(c.path ?? "")}`;
      return `[${e.kind}] ${clip(JSON.stringify(c), 300)}`;
    });
  let text = lines.join("\n");
  if (text.length <= budget) return text || "(기록 없음 — 작업 공간을 사용하지 않음)";
  const head = text.slice(0, Math.floor(budget * 0.6));
  const tail = text.slice(-Math.floor(budget * 0.35));
  text = `${head}\n…(중간 기록 생략)…\n${tail}`;
  return text;
}

export function summarizeArtifacts(arts: ArtifactEvidence[], budget = 30_000): string {
  if (!arts.length) return "(제출 파일 없음)";
  const per = Math.max(1500, Math.floor(budget / arts.length));
  return arts
    .map((a) => {
      const head = `### ${a.path} (${a.bytes ?? "?"} bytes${a.source === "slot" ? ", 제출 슬롯 업로드" : ""})`;
      if (a.text != null) return `${head}\n${clip(a.text, per)}`;
      if (a.imageIndex != null) return `${head}\n(이미지 — 아래 [첨부 이미지 ${a.imageIndex}] 로 직접 확인)`;
      return `${head}\n(본문 미포함 — 엑셀 등 바이너리이거나 크기·개수 한도 초과)`;
    })
    .join("\n\n");
}

export function buildWorkGradingMessages(input: {
  question: string;
  slots: RubricSlot[];
  answerKey: unknown;
  answerText: string;
  eventsText: string;
  artifactsText: string;
  /** 채점관이 직접 볼 이미지(차트 등). 비어 있으면 텍스트만 보낸다 */
  images?: GradingImage[];
  /** 판단력 문항: 함정 목록과 시스템 대조 결과. 있으면 함정 발견 여부를 AI 가 독립적으로 다시 판단한다 */
  trap?: { key: TrapKey; check: TrapCheck };
}) {
  const ak = (input.answerKey ?? {}) as Record<string, unknown>;
  let planted = ak.planted_errors ? `\n[심어 둔 오류 — 응시자가 찾아야 하는 것]\n${JSON.stringify(ak.planted_errors)}` : "";
  let nonErrors = ak.non_errors ? `\n[오류가 아닌 것 — 오류로 지적하면 감점]\n${JSON.stringify(ak.non_errors)}` : "";
  let trapOut = "";
  if (input.trap) {
    const g = trapsForGrader(input.trap.key);
    const c = input.trap.check;
    planted = `\n[심어 둔 함정 — 응시자가 찾아야 하는 것]\n${JSON.stringify(g.traps)}`;
    nonErrors = `\n[정상 정보 — 오류로 지적하면 감점]\n${JSON.stringify(g.non_errors)}` +
      `\n[시스템 대조 결과 — 함정 발견·오탐 점수는 이것으로 이미 정해졌다]\n` +
      `찾음: ${c.detected.map((d) => d.id).join(", ") || "없음"} / 놓침: ${c.missed.map((m) => m.id).join(", ") || "없음"} / ` +
      `오탐: ${c.false_positives.map((f) => f.id).join(", ") || "없음"}\n` +
      `위 기준 항목은 찾아낸 함정에 대해서만 근거·수정의 질을 본다. 그와 별도로, 각 함정을 응시자가 실제로 찾아냈는지 ` +
      `제출물과 기록만 보고 독립적으로 판단해 trap_review 에 적는다(시스템 결과를 따라 하지 말 것).`;
    trapOut = `,"trap_review":[{"id":"함정 id","found":true}]`;
  }
  const rubric = input.slots
    .map((s) => `- id="${s.id}" | ${s.label} | 배점 ${s.max_score}점${s.rubric ? ` | 기준: ${s.rubric}` : ""}`)
    .join("\n");

  const system =
    "당신은 AI 활용 실무 역량평가의 채점관입니다. 응시자가 AI 에이전트와 함께 과제를 수행한 기록과 산출물을 보고, " +
    "주어진 채점 기준 항목별로 점수를 매깁니다. 원칙: (1) 기준표에 없는 것으로 점수를 주거나 깎지 않는다. " +
    "(2) 산출물과 실행 기록으로 확인되는 것만 인정한다 — 말로만 했다고 한 것은 인정하지 않는다. " +
    "(3) AI 가 한 일이라도 응시자가 지시·검증해 결과에 반영했다면 응시자의 역량으로 본다. " +
    "(4) 근거는 기록·파일의 구체적 내용을 짚어 한두 문장으로 쓴다. " +
    "(5) 첨부 이미지(차트·그림)는 직접 보고 축·라벨·값·추세가 과제 요구와 맞는지 확인한다. " +
    "이미지로 확인할 수 없는 것은 추측하지 말고 '확인 불가'라고 근거에 쓴다. 반드시 JSON 만 출력한다.";

  const user = `[문항]
${input.question}

[채점 기준 항목]
${rubric}${planted}${nonErrors}

[응시자 제출 답안(텍스트)]
${input.answerText || "(없음)"}

[과정 기록 — 응시자와 AI 에이전트의 대화·실행]
${input.eventsText}

[제출 산출물]
${input.artifactsText}

다음 JSON 형식으로만 답하세요. scores 에는 위 모든 항목 id 를 빠짐없이 넣습니다.
{"scores":[{"id":"항목 id","score":정수,"reason":"근거"}],"summary":"전체 평가 한두 문장"${trapOut}}`;

  const images = input.images ?? [];
  if (!images.length) {
    return [
      { role: "system" as const, content: system },
      { role: "user" as const, content: user },
    ];
  }
  // 이미지는 순서대로 [첨부 이미지 n] 이름표를 붙여 산출물 목록과 맞춘다.
  const parts: ContentPart[] = [{ type: "text", text: user }];
  images.forEach((img, i) => {
    parts.push({ type: "text", text: `[첨부 이미지 ${i + 1}] ${img.path}` });
    parts.push({ type: "image_url", image_url: { url: img.dataUrl, detail: "high" } });
  });
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: parts },
  ];
}

/** 채점관 응답 → 배점 범위로 자른 항목 점수 + 피드백 */
export function parseWorkGrading(raw: string, slots: RubricSlot[]): WorkGradeResult {
  let obj: any = null;
  try {
    obj = JSON.parse(raw);
  } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) {
      try { obj = JSON.parse(m[0]); } catch { obj = null; }
    }
  }
  const byId = new Map<string, any>();
  for (const s of Array.isArray(obj?.scores) ? obj.scores : []) byId.set(String(s?.id), s);

  const slot_scores: Record<string, number> = {};
  const lines: string[] = [];
  for (const s of slots) {
    const r = byId.get(s.id);
    const n = Math.round(Number(r?.score));
    const score = Number.isFinite(n) ? Math.max(0, Math.min(s.max_score, n)) : 0;
    slot_scores[s.id] = score;
    const reason = r?.reason ? String(r.reason) : (r ? "" : "채점관 응답에 이 항목이 없어 0점 처리 — 확인 필요");
    lines.push(`[${s.label}] ${score}/${s.max_score}${reason ? ` — ${reason}` : ""}`);
  }
  const score = Object.values(slot_scores).reduce((a, b) => a + b, 0);
  const summary = obj?.summary ? `\n총평: ${String(obj.summary)}` : "";
  return {
    slot_scores,
    score,
    feedback: `[AI 실무형 채점 — 과정 기록·산출물 근거, 검토 후 수정 가능]\n${lines.join("\n")}${summary}`,
  };
}

/**
 * 이미지 첨부 채점 → 모델이 이미지를 거부하면 텍스트만으로 다시 채점하고, 그 사실을 피드백에 남긴다.
 * isFatal(e) 가 true 인 오류(한도 초과·크레딧 부족)는 재시도하지 않고 그대로 던진다.
 */
export async function askWithImageFallback(
  ask: (withImages: boolean) => Promise<string>,
  imageCount: number,
  isFatal: (e: unknown) => boolean,
): Promise<{ raw: string; note: string }> {
  if (imageCount === 0) return { raw: await ask(false), note: "" };
  try {
    return { raw: await ask(true), note: `\n(첨부 이미지 ${imageCount}개를 직접 보고 채점)` };
  } catch (e) {
    if (isFatal(e)) throw e;
    const raw = await ask(false);
    return { raw, note: `\n(이미지 ${imageCount}개를 채점 모델이 열지 못해 그림 내용은 확인하지 않았습니다 — 채점자 확인 필요)` };
  }
}
