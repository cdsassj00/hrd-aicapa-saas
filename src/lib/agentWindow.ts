// AI 작업 공간 창의 배치 계산 — 화면(AgentWorkspaceFrame)과 분리한 순수 함수.
//
// dock  문항 옆에 나란히(경계선을 끌어 폭 조절)
// float 띄운 창(머리띠를 끌어 이동, 가장자리를 끌어 크기 조절)
// full  문항 칸 전체를 덮는 큰 화면
// min   오른쪽 아래 버튼으로 내려 둠
export type WindowMode = 'dock' | 'float' | 'full' | 'min';
/** 문항이 바뀌어도 이어지는 모드. full·min 은 문항을 가리거나 작업 공간을 숨기므로 이어 가지 않는다. */
export type BaseMode = 'dock' | 'float';
export interface Area { w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export interface WindowPrefs { base: BaseMode; dock: number; float: Rect | null }

export const DOCK_MIN = 360;
export const DOCK_DEFAULT = 460;
/** 나란히 볼 때 문항 칸에 남기는 최소 폭 */
export const QUESTION_MIN = 380;
export const FLOAT_MIN_W = 360;
export const FLOAT_MIN_H = 380;
const EDGE_GAP = 16;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** 나란히 놓을 자리가 없는 좁은 화면인가. 폭을 아직 못 쟀으면(0) 아니라고 본다. */
export const isNarrow = (area: Area) => area.w > 0 && area.w < DOCK_MIN + QUESTION_MIN;

export function clampDock(w: number, area: Area): number {
  return clamp(w, DOCK_MIN, area.w > 0 ? area.w - QUESTION_MIN : Infinity);
}

/** 띄운 창이 영역 밖으로 나가지 않게 크기와 위치를 맞춘다. */
export function clampRect(r: Rect, area: Area): Rect {
  const w = clamp(r.w, Math.min(FLOAT_MIN_W, area.w), area.w);
  const h = clamp(r.h, Math.min(FLOAT_MIN_H, area.h), area.h);
  return { w, h, x: clamp(r.x, 0, area.w - w), y: clamp(r.y, 0, area.h - h) };
}

/** 처음 띄울 때 — 오른쪽 아래. */
export function defaultFloat(area: Area): Rect {
  const w = Math.min(560, area.w - EDGE_GAP * 2);
  const h = Math.min(680, area.h - EDGE_GAP * 2);
  return clampRect({ w, h, x: area.w - w - EDGE_GAP, y: area.h - h - EDGE_GAP }, area);
}

/** 가장자리를 끌었을 때. 반대쪽 변은 제자리에 둔다. */
export function resizeRect(r: Rect, edge: Edge, dx: number, dy: number, area: Area): Rect {
  let { x, y, w, h } = r;
  if (edge.includes('e')) w = clamp(r.w + dx, FLOAT_MIN_W, area.w - r.x);
  if (edge.includes('s')) h = clamp(r.h + dy, FLOAT_MIN_H, area.h - r.y);
  if (edge.includes('w')) { w = clamp(r.w - dx, FLOAT_MIN_W, r.x + r.w); x = r.x + r.w - w; }
  if (edge.includes('n')) { h = clamp(r.h - dy, FLOAT_MIN_H, r.y + r.h); y = r.y + r.h - h; }
  return clampRect({ x, y, w, h }, area);
}

/** 좁은 화면에서는 나란히·띄우기 대신 "내려 두기 ↔ 크게" 두 가지만 쓴다. */
export function effectiveMode(mode: WindowMode, area: Area): WindowMode {
  if (!isNarrow(area)) return mode;
  return mode === 'full' ? 'full' : 'min';
}

export function parsePrefs(raw: string | null, legacyDock?: string | null): WindowPrefs {
  const old = Number(legacyDock);
  const prefs: WindowPrefs = { base: 'dock', dock: old >= DOCK_MIN ? old : DOCK_DEFAULT, float: null };
  try {
    const v = JSON.parse(raw ?? 'null');
    if (v?.base === 'float') prefs.base = 'float';
    if (Number.isFinite(v?.dock) && v.dock >= DOCK_MIN) prefs.dock = v.dock;
    const f = v?.float;
    if (f && [f.x, f.y, f.w, f.h].every(Number.isFinite)) prefs.float = { x: f.x, y: f.y, w: f.w, h: f.h };
  } catch { /* 깨진 값은 기본값으로 */ }
  return prefs;
}
