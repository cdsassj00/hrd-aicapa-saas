// 산출물 미리보기·이미지 채점 공용 규칙 — 순수 TS(Deno·Vite 양쪽에서 import, 설계문서 §8).
//
// 응시자가 E2B 작업 공간에서 만든 파일을 (1) 시험 화면에서 바로 보고 (2) 채점자가 채점 화면에서 보고
// (3) AI 채점관이 이미지(차트)를 직접 보게 한다. 어떤 파일을 어떻게 보여 줄지는 이 한 곳에서 정한다.

export type PreviewKind = "image" | "html" | "text" | "pdf" | "none";

const EXT_KIND: Record<string, PreviewKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", svg: "image",
  html: "html", htm: "html",
  csv: "text", tsv: "text", txt: "text", md: "text", markdown: "text", json: "text", py: "text",
  ipynb: "text", js: "text", ts: "text", css: "text", sql: "text", xml: "text", yml: "text", yaml: "text", log: "text",
  pdf: "pdf",
};

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  html: "text/html", htm: "text/html", pdf: "application/pdf", csv: "text/csv", json: "application/json",
};

export function extOf(path: string): string {
  const m = path.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

export function previewKind(path: string): PreviewKind {
  return EXT_KIND[extOf(path)] ?? "none";
}

export function mimeOf(path: string): string {
  return MIME[extOf(path)] ?? (previewKind(path) === "text" ? "text/plain" : "application/octet-stream");
}

/** 미리보기로 내려보낼 최대 크기(바이트). 넘으면 "다운로드로 확인" 안내만 한다. */
export const PREVIEW_LIMITS: Record<Exclude<PreviewKind, "none">, number> = {
  image: 5 * 1024 * 1024,
  html: 2 * 1024 * 1024,
  text: 1024 * 1024,
  pdf: 10 * 1024 * 1024,
};

export function previewAllowed(path: string, bytes: number): { ok: true; kind: Exclude<PreviewKind, "none"> } | { ok: false; reason: "unsupported" | "too_large" } {
  const kind = previewKind(path);
  if (kind === "none") return { ok: false, reason: "unsupported" };
  if (bytes > PREVIEW_LIMITS[kind]) return { ok: false, reason: "too_large" };
  return { ok: true, kind };
}

// ── 이미지 채점 ────────────────────────────────────────────────────────
// 비전 모델이 받는 래스터 형식만(SVG 는 대부분 받지 않으므로 텍스트(XML)로 읽힌다).
const VISION_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
export const VISION_MAX_IMAGES = 4;
export const VISION_MAX_BYTES = 4 * 1024 * 1024;

export function isVisionImage(path: string): boolean {
  return VISION_EXT.has(extOf(path));
}

/** 바이트 → base64 (큰 배열에서도 콜스택이 넘치지 않게 나눠서). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export function toDataUrl(path: string, bytes: Uint8Array): string {
  return `data:${mimeOf(path)};base64,${bytesToBase64(bytes)}`;
}

/** 제출 슬롯 값 중 이 세션이 올린 스토리지 파일 경로만 고른다(외부 URL·텍스트 답은 제외). */
export function slotFilePaths(slotValues: unknown, sessionId: string): string[] {
  if (!slotValues || typeof slotValues !== "object") return [];
  const prefix = `${sessionId}/slots/`;
  const out: string[] = [];
  for (const v of Object.values(slotValues as Record<string, unknown>)) {
    for (const s of Array.isArray(v) ? v : [v]) {
      if (typeof s === "string" && s.startsWith(prefix) && !s.includes("..")) out.push(s);
    }
  }
  return out;
}

/** 슬롯 업로드 경로에서 원래 파일 이름 복원(`..._n-<base64url>.<ext>`). 실패하면 경로 끝 이름. */
export function slotFileName(path: string): string {
  const name = path.split("/").pop() ?? path;
  const m = name.match(/_n-([A-Za-z0-9_-]+)\.([A-Za-z0-9]+)$/);
  if (!m) return name;
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return name;
  }
}
