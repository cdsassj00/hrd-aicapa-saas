// AI 메시지 형식 — Deno 전역 없이 타입만(프런트 테스트도 import 한다).

/** OpenAI 호환 멀티모달 본문 조각. 이미지는 data URL(base64) 로 넣는다 — 실무형 채점에서 차트를 직접 보게. */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };
