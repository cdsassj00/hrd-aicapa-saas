// 범용 AI 활용 역량 면접 — 고정 질문 은행과 응시자별 질문 고르기.
//
// 면접은 시험 문제(가상 데이터)를 다시 묻는 자리가 아니다. 지원자가 평소 AI 를 어떻게 배우고, 어디에 쓰고,
// 어떻게 검증하고, 어떤 선을 지키는지 — 직무와 무관하게 통하는 AI 활용 역량을 확인한다.
//   - 질문은 이 은행에서만 고른다(AI 가 즉석에서 만들지 않는다). 지원자끼리 같은 질문으로 비교할 수 있어야
//     채용 면접이 공정하고, 전문가가 문구를 검토·관리할 수 있다.
//   - 시험 결과는 "무엇을 먼저 물을지"만 정한다: 과정 판정이 낮은 역량은 평소 방식인지 확인하고,
//     높은 역량은 시험에서만 그랬는지 재현되는 강점인지 확인한다.
//   - 모든 지원자에게 공통으로 묻는 질문(학습·도구 선택·보안 윤리)은 항상 넣는다.
// 문구를 바꾸면 docs/ASSESSMENT_RUBRIC.md 5절도 함께 고친다. Deno·Vite 공용 순수 TS.

import type { CompetencyCode, Level } from "./competencyRubric.ts";
import { LEVEL_LABEL, RUBRIC_BY_CODE } from "./competencyRubric.ts";

export type InterviewCategory =
  | "learn" | "tools" | "structure" | "automate" | "quality" | "verify" | "plan" | "ethics" | "spread" | "limits";

export const CATEGORY_LABEL: Record<InterviewCategory, string> = {
  learn: "학습·탐색",
  tools: "도구 선택·활용 범위",
  structure: "일 맡기기(과업 구조화)",
  automate: "반복 업무 자동화",
  quality: "결과물 품질",
  verify: "검증 습관",
  plan: "기획·설득",
  ethics: "보안·윤리·책임",
  spread: "동료와 나누기",
  limits: "AI의 한계 인식",
};

export interface BankQuestion {
  id: string;
  category: InterviewCategory;
  /** 관련 6대 역량(없으면 공통 소양) */
  competency: CompetencyCode | null;
  question: string;
  /** 이 질문으로 확인하려는 것 */
  intent: string;
  /** 꼬리 질문 — 상황·행동·결과를 구체화한다 */
  probes: string[];
  rubric: { strong: string; adequate: string; weak: string };
}

export const INTERVIEW_BANK: BankQuestion[] = [
  {
    id: "learn-1", category: "learn", competency: "CAP.A",
    question: "최근 6개월 안에 새로 익힌 AI 도구나 기능 하나를 골라, 어떻게 알게 됐고 어떻게 익혔고 지금 어떤 일에 쓰고 있는지 말씀해 주세요.",
    intent: "스스로 찾아 익히고 실제 일에 붙이는 학습 방식이 있는지",
    probes: ["처음 써 보고 기대와 달랐던 점은 무엇이었나요?", "익히는 데 시간을 얼마나, 어떤 방식으로 썼나요?"],
    rubric: {
      strong: "도구·계기·익힌 방법(공식 문서, 직접 실험, 다른 도구와 비교)·적용 결과를 구체적으로 말하고 한계도 안다",
      adequate: "도구와 용도는 말하지만 익힌 방법이나 효과가 막연하다",
      weak: "최근 익힌 것이 없거나, 들어 본 이름을 나열하는 데 그친다",
    },
  },
  {
    id: "learn-2", category: "learn", competency: "CAP.A",
    question: "AI 관련 새 소식은 주로 어디서 얻나요? 그중 실제로 써 본 것과 그냥 넘긴 것을 무엇을 기준으로 가르나요?",
    intent: "정보를 걸러 내는 자기 기준이 있는지",
    probes: ["써 봤다가 버린 도구가 있다면 왜 버렸나요?"],
    rubric: {
      strong: "출처를 구분해 보고, 내 일에 맞는지·검증 가능한지 같은 기준으로 골라 써 본다",
      adequate: "출처는 말하지만 고르는 기준이 분명하지 않다",
      weak: "화제가 된 것을 따라가거나 따로 찾아보지 않는다",
    },
  },
  {
    id: "tools-1", category: "tools", competency: null,
    question: "지금 하는 일(또는 공부)에서 AI를 어떤 일에 어떤 도구로 쓰는지, 반대로 일부러 AI를 쓰지 않는 일은 무엇인지 나눠서 말씀해 주세요.",
    intent: "목적에 따라 도구를 골라 쓰는지, 맡기면 안 되는 일을 아는지",
    probes: ["그 일에 그 도구를 고른 이유는 무엇인가요?", "AI를 쓰지 않는 일에 써 보면 무엇이 문제가 될까요?"],
    rubric: {
      strong: "일 종류별로 도구와 이유를 구분하고, 쓰지 않는 일과 그 이유(정확성·책임·보안)를 분명히 말한다",
      adequate: "쓰는 곳은 구체적이지만 쓰지 않는 기준은 막연하다",
      weak: "한 도구로 모든 일을 하거나, 쓰지 말아야 할 일을 생각해 보지 않았다",
    },
  },
  {
    id: "tools-2", category: "tools", competency: null,
    question: "같은 일을 여러 AI 도구로 해 본 적이 있나요? 결과가 어떻게 달랐고, 그래서 무엇을 고르게 됐나요?",
    intent: "도구 차이를 직접 비교해 판단하는지",
    probes: ["비교할 때 무엇을 기준으로 봤나요?"],
    rubric: {
      strong: "같은 과제로 비교한 경험이 있고, 품질·속도·비용·보안 같은 기준으로 고른 이유를 말한다",
      adequate: "비교 경험은 있으나 기준이 인상에 머문다",
      weak: "비교해 본 적이 없다",
    },
  },
  {
    id: "structure-1", category: "structure", competency: "CAP.B",
    question: "AI에게 일을 맡길 때 처음에 꼭 주는 정보가 있나요? 최근 맡긴 일 하나를 예로, 첫 지시를 그대로 말해 주세요.",
    intent: "목표·맥락·조건·결과 형식을 갖춰 일을 맡기는지",
    probes: ["그 지시로 원하는 결과가 바로 나왔나요? 아니었다면 무엇을 더 줬나요?"],
    rubric: {
      strong: "목적·대상·조건·형식·예시를 갖춘 지시를 재현하고, 왜 그 정보가 필요한지 설명한다",
      adequate: "핵심 요구는 담지만 조건·형식이 빠져 여러 번 고친다",
      weak: "한 줄 요청으로 맡기고 결과에 맞춘다",
    },
  },
  {
    id: "structure-2", category: "structure", competency: "CAP.B",
    question: "AI 결과가 기대와 달라 지시를 여러 번 고친 경험을 말씀해 주세요. 처음 지시에 무엇이 부족했고 어떻게 고쳤나요?",
    intent: "실패에서 지시 방식을 개선하는지",
    probes: ["그 뒤로 일을 맡기는 방식이 바뀐 점이 있나요?"],
    rubric: {
      strong: "부족했던 정보를 정확히 짚고, 그 경험으로 바뀐 자기 방식(템플릿·체크리스트)을 말한다",
      adequate: "고친 과정은 말하지만 원인 분석이 얕다",
      weak: "AI 성능 탓으로 돌린다",
    },
  },
  {
    id: "automate-1", category: "automate", competency: "CAP.C",
    question: "반복되는 일을 AI나 도구로 줄인 경험을 말씀해 주세요. 전에는 얼마나 걸렸고 지금은 어떤가요?",
    intent: "반복 업무를 찾아 도구로 바꾸는 개선 습관",
    probes: ["그 자동화가 틀린 결과를 낸 적은 없나요? 어떻게 알 수 있나요?"],
    rubric: {
      strong: "대상 업무·방법·절감 효과를 숫자로 말하고, 오류를 잡는 장치까지 갖췄다",
      adequate: "줄인 경험은 있지만 효과나 관리 방법이 막연하다",
      weak: "반복 업무를 그대로 하거나 경험이 없다",
    },
  },
  {
    id: "automate-2", category: "automate", competency: "CAP.C",
    question: "본인이 만든 자동화나 AI 활용 방법을 다른 사람도 그대로 쓰게 하려면 무엇을 남겨야 한다고 보나요? 실제로 남긴 적이 있나요?",
    intent: "개인 요령을 재사용 가능한 절차로 만드는지",
    probes: ["담당자가 바뀌어도 같은 결과가 나오게 하려면요?"],
    rubric: {
      strong: "프롬프트·코드·절차·검증 방법을 문서로 남겨 공유한 경험이 있다",
      adequate: "필요성은 알지만 남긴 경험은 적다",
      weak: "자기만 쓰는 방식으로 둔다",
    },
  },
  {
    id: "quality-1", category: "quality", competency: "CAP.D",
    question: "AI가 만든 문서·표·코드를 그대로 내보내도 된다고 판단하는 기준은 무엇인가요? 기준에 못 미쳐 고친 사례도 들어 주세요.",
    intent: "결과물의 품질 기준을 스스로 갖고 있는지",
    probes: ["받는 사람에 따라 기준이 달라지나요?"],
    rubric: {
      strong: "형식·정확성·읽는 사람 기준을 구체적으로 갖고, 고친 사례로 보여 준다",
      adequate: "기준은 있으나 막연하다(대충 읽어 본다)",
      weak: "그대로 내보내거나 기준이 없다",
    },
  },
  {
    id: "verify-1", category: "verify", competency: "CAP.E",
    question: "AI가 그럴듯하지만 틀린 답을 준 경험이 있나요? 어떻게 알아챘고, 알아채지 못했다면 무슨 일이 생겼을까요?",
    intent: "AI 결과를 의심하고 확인하는 습관이 실제 경험으로 있는지",
    probes: ["그 뒤로 확인하는 방식이 바뀌었나요?"],
    rubric: {
      strong: "구체적 사례와 알아챈 단서(출처 대조·검산·상식 확인)를 말하고, 이후 생긴 자기 확인 절차가 있다",
      adequate: "틀린 경험은 있지만 우연히 알게 됐다",
      weak: "틀린 적이 없다고 하거나 확인하지 않는다",
    },
  },
  {
    id: "verify-2", category: "verify", competency: "CAP.E",
    question: "AI가 준 숫자나 사실을 보고서에 쓰기 전에 확인하는 자기만의 방법이 있나요? 항상 하나요, 경우에 따라 하나요?",
    intent: "검증을 언제, 얼마나 하는지 판단 기준",
    probes: ["시간이 없을 때는 무엇까지 확인하나요?"],
    rubric: {
      strong: "위험도에 따라 확인 수준을 나누는 기준이 있고, 최소한 지키는 확인이 있다",
      adequate: "확인은 하지만 기준 없이 그때그때 한다",
      weak: "확인하지 않거나 AI가 정확하다고 믿는다",
    },
  },
  {
    id: "plan-1", category: "plan", competency: "CAP.F",
    question: "AI를 활용해 만든 기획이나 분석으로 상사·고객을 설득한 경험이 있나요? AI 결과와 본인 판단이 달랐던 부분이 있었나요?",
    intent: "AI 결과를 자기 판단으로 다듬어 설득하는지",
    probes: ["상대가 가장 많이 반박한 부분은 무엇이었나요?"],
    rubric: {
      strong: "AI 초안과 자기 판단이 갈린 지점과 이유, 설득 결과를 구체적으로 말한다",
      adequate: "결과물은 만들었지만 자기 판단의 몫이 분명하지 않다",
      weak: "AI 결과를 거의 그대로 썼다",
    },
  },
  {
    id: "plan-2", category: "plan", competency: "CAP.F",
    question: "AI로 만든 결과물을 보고할 때 AI 사용 사실을 밝히나요? 어떤 경우에 어떻게 밝히나요?",
    intent: "AI 활용을 투명하게 다루는 태도와 판단",
    probes: ["밝히지 않아서 문제가 될 수 있는 상황은 무엇일까요?"],
    rubric: {
      strong: "밝히는 기준(근거 자료·대외 문서·의사결정용)과 방식이 있고 이유가 분명하다",
      adequate: "상황에 따라 다르다고만 한다",
      weak: "밝힐 필요가 없다고 본다",
    },
  },
  {
    id: "ethics-1", category: "ethics", competency: null,
    question: "회사 자료를 외부 AI 서비스에 넣어도 되는지 어떻게 판단하나요? 넣지 않기로 한 실제 사례가 있나요?",
    intent: "개인정보·기밀을 지키는 판단 기준",
    probes: ["꼭 AI가 필요한데 자료를 넣을 수 없다면 어떻게 하겠습니까?"],
    rubric: {
      strong: "자료 등급(개인정보·기밀·공개)과 서비스 조건(학습 사용 여부·사내 도구)으로 판단하고, 가명화 등 대안을 말한다",
      adequate: "조심해야 한다는 것은 알지만 기준이 막연하다",
      weak: "생각해 본 적이 없거나 편하면 넣는다",
    },
  },
  {
    id: "ethics-2", category: "ethics", competency: null,
    question: "AI 결과물에 저작권·개인정보·편향 문제가 있을 수 있다고 느낀 적이 있나요? 어떻게 처리했나요?",
    intent: "결과물의 책임을 자기 몫으로 보는지",
    probes: ["그 결과물이 문제가 됐다면 책임은 누구에게 있다고 보나요?"],
    rubric: {
      strong: "구체 사례와 확인·수정 방법을 말하고, 최종 책임을 자기 몫으로 본다",
      adequate: "문제 가능성은 알지만 대응 경험이 없다",
      weak: "AI가 만든 것이니 문제없다고 본다",
    },
  },
  {
    id: "spread-1", category: "spread", competency: "CAP.F",
    question: "주변 동료가 AI를 더 잘 쓰도록 도운 경험이 있나요? 무엇을 어떻게 나눴고 반응은 어땠나요?",
    intent: "개인 활용을 팀 역량으로 넓히는지",
    probes: ["잘 안 받아들여졌던 경우는 왜 그랬을까요?"],
    rubric: {
      strong: "나눈 내용·방식·결과(팀이 바뀐 점)를 구체적으로 말한다",
      adequate: "가끔 알려 준 정도다",
      weak: "경험이 없거나 관심이 없다",
    },
  },
  {
    id: "limits-1", category: "limits", competency: null,
    question: "AI에 맡기면 안 된다고 보는 일은 무엇이고, 그 이유는요? 그 경계가 1~2년 안에 바뀔 것 같나요?",
    intent: "AI의 한계와 사람의 몫을 구분하는 관점",
    probes: ["그 경계가 바뀌면 본인 일은 어떻게 달라질까요?"],
    rubric: {
      strong: "책임·판단·관계·정확성 기준으로 경계를 설명하고, 변화에 대한 자기 대비가 있다",
      adequate: "한계는 말하지만 이유가 일반론이다",
      weak: "다 맡길 수 있다고 보거나 반대로 쓸 일이 없다고 본다",
    },
  },
];

const BY_ID = new Map(INTERVIEW_BANK.map((q) => [q.id, q]));
const firstOf = (c: InterviewCategory) => INTERVIEW_BANK.find((q) => q.category === c)!;
const CATEGORY_OF: Record<CompetencyCode, InterviewCategory> = {
  "CAP.A": "learn", "CAP.B": "structure", "CAP.C": "automate", "CAP.D": "quality", "CAP.E": "verify", "CAP.F": "plan",
};

export interface SelectedQuestion extends BankQuestion {
  /** 왜 이 지원자에게 이 질문을 하는가 */
  why: string;
  /** common = 모든 지원자 공통, gap = 낮게 판정된 역량 확인, strength = 강점 재현 확인 */
  reason: "common" | "gap" | "strength";
}

export interface JudgmentLite { code: CompetencyCode; level: Level; evidence?: { ref: string }[] }

/**
 * 지원자별 면접 순서 정하기(최대 6문항).
 *   공통: 학습·도구 선택(앞) + 보안·윤리(끝) — 모든 지원자에게 같은 질문
 *   맞춤: 과정 판정이 가장 낮은 역량 2개(보통 이하) → 평소 방식인지 확인
 *         가장 높은 역량 1개(양호 이상) → 시험에서만 그랬는지 확인
 *   판정이 없으면 일 맡기기·검증·기획 기본 질문으로 채운다.
 */
export function selectInterview(judgments: JudgmentLite[] = []): { goal: string; questions: SelectedQuestion[] } {
  const name = (c: CompetencyCode) => RUBRIC_BY_CODE[c]?.name ?? c;
  const ref = (j: JudgmentLite) => (j.evidence?.[0]?.ref ? `, 근거 ${j.evidence[0].ref}` : "");
  const common = (q: BankQuestion): SelectedQuestion => ({ ...q, reason: "common", why: "모든 지원자 공통 질문 — 같은 질문으로 지원자를 비교합니다" });

  const sorted = [...judgments].sort((a, b) => a.level - b.level || a.code.localeCompare(b.code));
  const gaps = sorted.filter((j) => j.level <= 2).slice(0, 2);
  const top = [...sorted].reverse().find((j) => j.level >= 3 && !gaps.some((g) => g.code === j.code));

  const tailored: SelectedQuestion[] = [];
  const used = new Set<string>(["learn-1", "tools-1", "ethics-1"]);
  const pick = (cat: InterviewCategory) => INTERVIEW_BANK.find((q) => q.category === cat && !used.has(q.id));
  for (const g of gaps) {
    const q = pick(CATEGORY_OF[g.code]);
    if (!q) continue;
    used.add(q.id);
    tailored.push({ ...q, reason: "gap", why: `시험 과정 판정에서 ${name(g.code)} '${LEVEL_LABEL[g.level]}'${ref(g)} — 평소에도 그렇게 일하는지 확인합니다` });
  }
  if (top) {
    const q = pick(CATEGORY_OF[top.code]);
    if (q) {
      used.add(q.id);
      tailored.push({ ...q, reason: "strength", why: `시험 과정 판정에서 ${name(top.code)} '${LEVEL_LABEL[top.level]}'${ref(top)} — 시험에서만이 아니라 평소에도 재현되는 강점인지 확인합니다` });
    }
  }
  for (const cat of ["structure", "verify", "plan"] as InterviewCategory[]) {
    if (tailored.length >= 3) break;
    const q = pick(cat);
    if (q) { used.add(q.id); tailored.push(common(q)); }
  }

  const questions = [common(firstOf("learn")), common(firstOf("tools")), ...tailored, common(BY_ID.get("ethics-1")!)].slice(0, 6);
  const goal = gaps.length
    ? `시험에서 낮게 판정된 ${gaps.map((g) => name(g.code)).join("·")}이 평소 일하는 방식인지, 그리고 AI를 스스로 배우고 골라 쓰는 습관이 있는지 확인합니다.`
    : judgments.length
      ? "시험에서 보인 역량이 평소에도 재현되는지, AI를 스스로 배우고 골라 쓰는 습관이 있는지 확인합니다."
      : "AI를 스스로 배우고, 목적에 맞게 골라 쓰고, 결과를 검증하고, 선을 지키는지 — 직무와 무관한 AI 활용 역량을 확인합니다.";
  return { goal, questions };
}
