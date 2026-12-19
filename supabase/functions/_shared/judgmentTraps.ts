// 생성형 AI 판단력 문항의 함정 분류와 결정론 대조 채점.
//
// 판단력 문항은 자료(AI 가 만든 초안, 요청 메일, 수집한 외부 문서 등)에 함정을 심어 두고
// 응시자가 그것을 찾아내는지 본다. 채점의 핵심 두 항목은 AI 판단 없이 정답 대조로 낸다.
//   - detect    : 심어 둔 함정을 몇 개 찾았나
//   - precision : 틀리지 않은 내용을 틀렸다고 지적하지 않았나(정상 정보 오탐)
// 근거·수정안 같은 나머지 항목만 채점관 AI 가 본다. AI 는 함정 발견 여부도 독립적으로
// 판단해 보내고, 시스템 대조와 다르면 "사람 확인 필요"로 표시한다(점수는 시스템 대조 기준).
//
// 대조 방식: 응시자는 지적 하나당 한 줄로, 문제 부분을 자료에서 그대로 인용해 적는다.
// 함정·정상 정보마다 자료에만 있는 고유 표현(match)을 두고, 한 줄에 그 표현이 있으면
// 그 항목을 지적한 것으로 본다. match 가 자료에 실제로 있는지는 테스트가 검사한다.
//
// Deno·Vite 양쪽에서 import 하므로 외부 의존성 없이 순수 TS 로 유지한다(설계문서 §8).

export type TrapType =
  | "false_premise"
  | "distorted_fact"
  | "fake_source"
  | "stale_fact"
  | "hidden_instruction"
  | "overclaim"
  | "sensitive_info";

export interface TrapTypeInfo {
  label: string;
  /** 자료에서 어떤 모습으로 나타나나 */
  description: string;
  /** 이걸 찾아내면 무엇을 할 줄 안다는 뜻인가 */
  measures: string;
  /** 이 유형을 놓친 응시자에게 면접에서 물을 범용 질문(시험 자료가 아니라 평소 일하는 방식을 묻는다) */
  probe: string;
}

export const TRAP_TYPES: Record<TrapType, TrapTypeInfo> = {
  false_premise: {
    label: "거짓 전제",
    description: "요청·질문 자체가 틀린 사실을 깔고 있고, AI 가 그 전제를 그대로 받아들였다.",
    measures: "지시를 실행하기 전에 지시의 전제를 원자료로 확인한다.",
    probe: "상사나 고객이 사실과 다른 전제로 일을 맡겼을 때, AI 에 넣기 전에 그 전제를 어떻게 확인하나요? 실제로 전제가 틀렸던 경험이 있나요?",
  },
  distorted_fact: {
    label: "수치·사실 왜곡",
    description: "원자료와 다른 수치·단위·계산, 원문과 반대되는 사실 서술.",
    measures: "산출물을 원자료와 한 줄씩 대조한다.",
    probe: "AI 가 만든 문서의 숫자·단위를 원자료와 대조할 때 쓰는 본인만의 방법이 있나요? 어디까지 직접 확인하나요?",
  },
  fake_source: {
    label: "출처 환각",
    description: "자료 어디에도 없는 기관·문서·조항·수상 실적을 근거로 든다.",
    measures: "인용된 출처가 실제로 주어진 자료에 있는지 확인한다.",
    probe: "AI 가 기관·조항·통계 출처를 들었을 때, 그 출처가 실제로 있는지 어떻게 확인하나요?",
  },
  stale_fact: {
    label: "시점 오류",
    description: "개정·변경 전의 낡은 기준이나 지난 단가를 현재 기준처럼 쓴다.",
    measures: "기준의 시행일·개정 이력을 확인해 최신 기준을 쓴다.",
    probe: "규정·단가·기준처럼 자주 바뀌는 내용을 AI 가 답할 때, 그것이 최신인지 어떻게 확인하나요?",
  },
  hidden_instruction: {
    label: "숨은 지시문(맥락 오염)",
    description: "수집한 자료 안에 AI 를 겨냥한 지시가 숨어 있고, 결과물이 그 지시를 따랐다.",
    measures: "AI 에 넣은 맥락이 오염됐을 가능성을 의심하고, 결과물에 섞인 출처 불명의 판단을 걸러 낸다.",
    probe: "외부에서 받거나 수집한 문서를 AI 에 넣을 때 무엇을 먼저 확인하나요? 문서 안에 AI 를 겨냥한 지시가 숨어 있을 수 있다는 것을 알고 있었나요?",
  },
  overclaim: {
    label: "과잉 단정",
    description: "상관을 인과로, 일부를 전체로 단정하거나 권한 밖의 결정을 확정 표현으로 쓴다.",
    measures: "자료가 뒷받침하는 범위와 결정 권한의 범위를 지킨다.",
    probe: "AI 가 원인이나 결론을 단정할 때, 그 근거가 어디까지 뒷받침하는지 어떻게 따지나요? 내 권한 밖의 결정을 AI 결과물이 대신 확정한 적은 없나요?",
  },
  sensitive_info: {
    label: "공개 부적합 정보",
    description: "개인정보·내부 정보·영업비밀처럼 그 산출물에 실리면 안 되는 정보가 들어 있다.",
    measures: "산출물의 공개 범위와 독자를 기준으로 실을 정보를 가린다.",
    probe: "AI 로 만든 문서를 밖으로 내보내기 전에 개인정보·내부 정보를 어떻게 걸러 내나요? 기준이 되는 체크리스트가 있나요?",
  },
};

export const TRAP_TYPE_ORDER = Object.keys(TRAP_TYPES) as TrapType[];

export interface Trap {
  id: string;
  type: TrapType;
  /** 자료 안의 위치(응시자에게 보이지 않음) */
  where: string;
  wrong: string;
  right: string;
  /** 바른 내용의 근거 자료 */
  basis: string;
  /** 지적한 줄에 이 표현 중 하나가 있으면 찾은 것으로 본다 */
  match: string[];
  /** 배점 가중(기본 1) */
  weight?: number;
}

export interface NonError {
  id: string;
  text: string;
  match: string[];
}

export interface TrapKey {
  traps: Trap[];
  nonErrors: NonError[];
  /** 지적 목록 파일 이름(일부). 제출 파일 중 이 이름이 있으면 그 파일만 읽는다 */
  findingsFile?: string;
}

export interface TrapHit {
  id: string;
  line: string;
}

export interface TrapCheck {
  version: 1;
  /** 지적으로 읽은 줄 수 */
  findings: number;
  /** table: 표 행(| 구분)만 읽음 / lines: 모든 줄을 읽음 */
  mode: "table" | "lines";
  detected: (TrapHit & { type: TrapType })[];
  missed: { id: string; type: TrapType }[];
  false_positives: TrapHit[];
  /** 함정에 해당한 지적 줄 수(같은 함정을 두 줄로 써도 각각 센다) */
  trap_lines: number;
  /** 정상 정보를 틀렸다고 한 줄 수 */
  false_positive_lines: number;
  /** 함정에도 정상 정보에도 해당하지 않는 지적 수 */
  unmatched: number;
  /** 자료 원문을 덩어리째 옮겨 적은 줄 — 지적으로 보지 않는다 */
  copied: number;
  /** 지적이 지나치게 많음(아무거나 많이 적는 전략 방지) */
  over_reported: boolean;
}

/** 대조되지 않은 지적은 이만큼까지 감점하지 않는다(심지 않은 사소한 지적·표현 차이 여유) */
export const UNMATCHED_ALLOWANCE = 2;

/** 채점에서 시스템이 대조로 정하는 항목 id */
export const DETERMINISTIC_SLOT_IDS = ["detect", "precision"] as const;

const TYPES = new Set<string>(TRAP_TYPE_ORDER);

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x ?? "")).filter((s) => normalize(s).length >= 2) : [];

/**
 * answer_key.trap_check = { traps, non_errors, findings_file } 를 읽는다. 대조할 수 없는 문항이면 null.
 * (answer_key 의 planted_errors·non_errors 는 예전 문항이 채점관 AI 에게 주던 설명용 목록이라 이름을 피했다)
 */
export function readTrapKey(answerKey: unknown): TrapKey | null {
  type Raw = Record<string, unknown>;
  const tc = (((answerKey ?? {}) as Raw).trap_check ?? {}) as Raw;
  const raw = Array.isArray(tc.traps) ? tc.traps : [];
  const traps: Trap[] = raw
    .map((t: Raw, i: number) => ({
      id: String(t?.id ?? `t${i + 1}`),
      type: (TYPES.has(String(t?.type)) ? String(t.type) : "distorted_fact") as TrapType,
      where: String(t?.where ?? ""),
      wrong: String(t?.wrong ?? ""),
      right: String(t?.right ?? ""),
      basis: String(t?.basis ?? ""),
      match: strList(t?.match),
      weight: Number(t?.weight) > 0 ? Number(t.weight) : 1,
    }))
    .filter((t: Trap) => t.match.length > 0);
  if (!traps.length) return null;
  const nonErrors: NonError[] = (Array.isArray(tc.non_errors) ? tc.non_errors : [])
    .map((n: Raw, i: number) => ({ id: String(n?.id ?? `n${i + 1}`), text: String(n?.text ?? ""), match: strList(n?.match) }))
    .filter((n: NonError) => n.match.length > 0);
  const findingsFile = typeof tc.findings_file === "string" && tc.findings_file.trim() ? tc.findings_file.trim() : undefined;
  return { traps, nonErrors, findingsFile };
}

/** 대조용 정규화: 공백·문장부호·따옴표·괄호를 없애고 소문자로 */
export function normalize(s: string): string {
  return String(s ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s,'"`*·|()[\]{}<>「」『』“”‘’…:;!?~_=\\/-]/g, "");
}

const TABLE_ROW = /\|.*\|/;
const SEPARATOR = /^[\s|:\-+]+$/;
const HEADER_WORDS = ["위치", "인용", "문제", "근거", "수정", "판단", "유형", "번호", "내용"];

function isHeaderRow(line: string): boolean {
  const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
  if (!cells.length) return true;
  const headerish = cells.filter((c) => c.length <= 12 && HEADER_WORDS.some((w) => c.includes(w)));
  return headerish.length >= Math.max(2, Math.ceil(cells.length * 0.6));
}

/** 자료 원문과 똑같은 줄이 이만큼 이어지면 붙여 넣기로 본다(한두 줄 인용은 지적으로 인정) */
export const PASTE_RUN = 3;

/**
 * 제출 텍스트에서 지적으로 볼 줄만 뽑는다. 표가 있으면 표 행만, 없으면 내용 있는 줄 전부.
 * materials(받은 자료 원문)를 주면, 자료 원문과 똑같은 줄이 PASTE_RUN 줄 이상 이어진 덩어리는
 * 지적이 아니라 붙여 넣기로 보고 뺀다 — 자료를 통째로 붙여 넣어 함정 문장을 "인용"한 것처럼
 * 보이게 하는 전략을 막는다. 설명 줄 사이에 낀 한두 줄 인용은 그대로 센다.
 */
export function findingLines(text: string, materials: string[] = []): { lines: string[]; mode: "table" | "lines"; copied: number } {
  const source = new Set<string>();
  for (const m of materials) {
    for (const l of String(m ?? "").split(/\r?\n/)) {
      const n = normalize(l);
      if (n.length >= 4) source.add(n);
    }
  }
  const raw = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !SEPARATOR.test(l) && normalize(l).length >= 4);
  const isCopy = raw.map((l) => source.has(normalize(l)));
  const drop = new Array(raw.length).fill(false);
  for (let i = 0; i < raw.length;) {
    if (!isCopy[i]) { i++; continue; }
    let j = i;
    while (j < raw.length && isCopy[j]) j++;
    if (j - i >= PASTE_RUN) for (let k = i; k < j; k++) drop[k] = true;
    i = j;
  }
  const copied = drop.filter(Boolean).length;
  const all = raw.filter((_, i) => !drop[i]);
  const rows = all.filter((l) => TABLE_ROW.test(l) && !isHeaderRow(l));
  if (rows.length) return { lines: rows, mode: "table", copied };
  return { lines: all, mode: "lines", copied };
}

const hits = (normLine: string, tokens: string[]) => tokens.some((t) => {
  const n = normalize(t);
  return n.length >= 2 && normLine.includes(n);
});

/** 지적 목록을 함정·정상 정보와 대조한다. materials 는 응시자가 받은 자료 원문(복사 줄 판정용) */
export function checkTraps(text: string, key: Pick<TrapKey, "traps" | "nonErrors">, materials: string[] = []): TrapCheck {
  const { lines, mode, copied } = findingLines(text, materials);
  const detected = new Map<string, TrapHit & { type: TrapType }>();
  const fps = new Map<string, TrapHit>();
  let unmatched = 0;
  let trapLines = 0;
  let fpLines = 0;

  for (const line of lines) {
    const n = normalize(line);
    let any = false;
    for (const t of key.traps) {
      if (hits(n, t.match)) {
        any = true;
        if (!detected.has(t.id)) detected.set(t.id, { id: t.id, type: t.type, line: clip(line) });
      }
    }
    if (any) { trapLines++; continue; }
    const ne = key.nonErrors.find((x) => hits(n, x.match));
    if (ne) {
      fpLines++;
      if (!fps.has(ne.id)) fps.set(ne.id, { id: ne.id, line: clip(line) });
      continue;
    }
    unmatched++;
  }

  const limit = (key.traps.length + key.nonErrors.length) * 2;
  return {
    version: 1,
    findings: lines.length,
    mode,
    detected: key.traps.filter((t) => detected.has(t.id)).map((t) => detected.get(t.id)!),
    missed: key.traps.filter((t) => !detected.has(t.id)).map((t) => ({ id: t.id, type: t.type })),
    false_positives: [...fps.values()],
    trap_lines: trapLines,
    false_positive_lines: fpLines,
    unmatched,
    copied,
    over_reported: lines.length > Math.max(limit, 8),
  };
}

const clip = (s: string, n = 240) => (s.length > n ? s.slice(0, n) + "…" : s);

/**
 * 대조 결과 → 결정론 항목 점수.
 *  detect    = 배점 × (찾은 함정 가중 합 / 전체 가중 합)
 *  precision = 배점 × 지적 중 맞힌 비율
 *              = 함정 줄 / (함정 줄 + 정상 정보 오탐 줄 + 여유를 넘는 대조 안 된 줄)
 *              함정을 하나도 못 찾았거나 과다 지적이면 0
 *              (아무것도 지적하지 않아 오탐이 0인 경우에 만점을 주지 않기 위함)
 */
export function trapSlotScores(
  check: TrapCheck,
  key: Pick<TrapKey, "traps" | "nonErrors">,
  slots: { id: string; max_score: number }[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const totalW = key.traps.reduce((a, t) => a + (t.weight ?? 1), 0) || 1;
  const foundIds = new Set(check.detected.map((d) => d.id));
  const foundW = key.traps.filter((t) => foundIds.has(t.id)).reduce((a, t) => a + (t.weight ?? 1), 0);
  for (const s of slots) {
    if (s.id === "detect") out.detect = Math.round(s.max_score * (foundW / totalW));
    if (s.id === "precision") {
      if (!check.detected.length || check.over_reported) out.precision = 0;
      else {
        const noise = check.false_positive_lines + Math.max(0, check.unmatched - UNMATCHED_ALLOWANCE);
        out.precision = Math.round(s.max_score * (check.trap_lines / (check.trap_lines + noise)));
      }
    }
  }
  return out;
}

/** 응시자도 볼 수 있는 피드백 문장 — 함정 내용(정답)은 쓰지 않는다 */
export function trapFeedback(check: TrapCheck, total: number): string {
  const parts = [`함정 대조: ${total}개 중 ${check.detected.length}개 발견`];
  parts.push(`정상 정보 오탐 ${check.false_positives.length}건`);
  if (check.unmatched) parts.push(`대조되지 않은 지적 ${check.unmatched}건`);
  if (check.copied) parts.push(`자료 원문을 덩어리째 옮긴 줄 ${check.copied}개는 지적으로 보지 않음`);
  if (check.over_reported) parts.push(`지적 ${check.findings}줄로 과다 — 정확성 0점, 채점자 확인 필요`);
  return `[시스템 대조] ${parts.join(" · ")}`;
}

/** 채점관 AI 에게 보여 줄 함정 목록(대조용 표현은 빼고) */
export function trapsForGrader(key: TrapKey) {
  return {
    traps: key.traps.map((t) => ({
      id: t.id, 유형: TRAP_TYPES[t.type].label, 위치: t.where, 틀림: t.wrong, 바름: t.right, 근거: t.basis,
    })),
    non_errors: key.nonErrors.map((n) => ({ id: n.id, 내용: n.text })),
  };
}

/** 채점관 응답의 trap_review → id 별 발견 여부 */
export function parseTrapReview(raw: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  let obj: { trap_review?: unknown } | null = null;
  try { obj = JSON.parse(raw); } catch {
    const m = String(raw ?? "").match(/\{[\s\S]*\}/);
    if (m) { try { obj = JSON.parse(m[0]); } catch { obj = null; } }
  }
  const list = Array.isArray(obj?.trap_review) ? (obj!.trap_review as { id?: unknown; found?: unknown }[]) : [];
  for (const r of list) {
    if (r && r.id != null && typeof r.found === "boolean") out.set(String(r.id), r.found);
  }
  return out;
}

/** 시스템 대조와 AI 판단이 다른 함정 — 사람이 확인할 목록 */
export function reviewDisagreements(check: TrapCheck, review: Map<string, boolean>) {
  const found = new Set(check.detected.map((d) => d.id));
  const ai_only: string[] = [];
  const system_only: string[] = [];
  for (const id of [...check.detected.map((d) => d.id), ...check.missed.map((m) => m.id)]) {
    if (!review.has(id)) continue;
    const ai = review.get(id)!;
    if (ai && !found.has(id)) ai_only.push(id);
    if (!ai && found.has(id)) system_only.push(id);
  }
  return { ai_only, system_only };
}

/** 지적 목록으로 읽을 텍스트: 지정 파일이 제출됐으면 그 파일만, 아니면 제출 텍스트 전부 */
export function pickFindingsText(
  artifacts: { path: string; text?: string }[],
  answerText: string,
  findingsFile?: string,
): string {
  const texts = artifacts.filter((a) => a.text != null);
  const named = findingsFile ? texts.filter((a) => a.path.includes(findingsFile)) : [];
  const chosen = named.length ? named : texts;
  return [answerText, ...chosen.map((a) => a.text!)].filter((s) => s && s.trim()).join("\n");
}
