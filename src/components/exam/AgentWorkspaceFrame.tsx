// AI 작업 공간을 담는 창 — 나란히·띄우기·크게·내리기를 오간다.
//
// 안에 든 작업 공간(대화·파일 목록)은 모드가 바뀌어도 같은 자리에 마운트돼 있어야 한다.
// 다시 마운트되면 대화가 사라지므로, 모드마다 다른 요소를 그리지 않고 한 상자의 위치만 바꾼다.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { Bot, Loader2, Maximize2, Minimize2, Minus, PanelRight, PictureInPicture2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  clampDock, clampRect, defaultFloat, effectiveMode, isNarrow, parsePrefs, resizeRect, DOCK_DEFAULT,
  type Area, type Edge, type Rect, type WindowMode,
} from '@/lib/agentWindow';

const PREFS_KEY = 'exam.agentWindow';
const LEGACY_KEY = 'exam.agentWidth';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

export interface FrameSlots {
  /** 작업 공간 머리띠 오른쪽에 놓을 창 버튼 */
  actions: ReactNode;
  /** 머리띠에 붙일 끌기·더블클릭 처리 */
  headerProps: HTMLAttributes<HTMLElement>;
}

interface Props {
  /** 문항이 바뀌면 문항을 가리거나 작업 공간을 숨기는 모드를 푼다 */
  questionId: string;
  busy: boolean;
  /** 지금까지 받은 AI 답변 수 — 내려 둔 동안 늘면 버튼에 알린다 */
  replies: number;
  children: (slots: FrameSlots) => ReactNode;
}

const HANDLES: { edge: Edge; className: string }[] = [
  { edge: 'n', className: 'inset-x-3 top-0 h-1.5 cursor-ns-resize' },
  { edge: 's', className: 'inset-x-3 bottom-0 h-1.5 cursor-ns-resize' },
  { edge: 'w', className: 'inset-y-3 left-0 w-1.5 cursor-ew-resize' },
  { edge: 'e', className: 'inset-y-3 right-0 w-1.5 cursor-ew-resize' },
  { edge: 'nw', className: 'left-0 top-0 h-3.5 w-3.5 cursor-nwse-resize' },
  { edge: 'ne', className: 'right-0 top-0 h-3.5 w-3.5 cursor-nesw-resize' },
  { edge: 'sw', className: 'bottom-0 left-0 h-3.5 w-3.5 cursor-nesw-resize' },
  { edge: 'se', className: 'bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize' },
];

export default function AgentWorkspaceFrame({ questionId, busy, replies, children }: Props) {
  const [prefs, setPrefs] = useState(() => parsePrefs(read(PREFS_KEY), read(LEGACY_KEY)));
  const [wanted, setWanted] = useState<WindowMode>(prefs.base);
  const [area, setArea] = useState<Area>({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);
  const boxRef = useRef<HTMLElement>(null);
  const seen = useRef(replies);

  const mode = effectiveMode(wanted, area);
  const narrow = isNarrow(area);
  const dock = clampDock(prefs.dock, area);
  const float = clampRect(prefs.float ?? defaultFloat(area), area);

  useLayoutEffect(() => {
    const parent = boxRef.current?.parentElement;
    if (!parent) return;
    const measure = () => setArea({ w: parent.clientWidth, h: parent.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setWanted((m) => (m === 'full' || m === 'min' ? prefs.base : m));
    seen.current = replies;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 문항이 바뀔 때만
  }, [questionId]);

  // 끄는 동안에는 저장하지 않는다(움직일 때마다 쓰지 않게).
  useEffect(() => {
    if (dragging) return;
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* 저장 못 해도 동작 */ }
  }, [prefs, dragging]);

  if (mode !== 'min') seen.current = replies;
  const unread = mode === 'min' && replies > seen.current;

  const choose = (m: WindowMode) => {
    if (m === 'dock' || m === 'float') setPrefs((p) => ({ ...p, base: m, float: m === 'float' ? float : p.float }));
    setWanted(m);
  };
  const restore = () => setWanted(narrow ? 'min' : prefs.base);

  // 포인터를 잡아 두면(capture) 감독 화면 같은 iframe 위를 지나도 끌기가 끊기지 않는다.
  const drag = useCallback((e: RPointerEvent<HTMLElement>, cursor: string, onMove: (dx: number, dy: number) => void) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { clientX, clientY, pointerId } = e;
    el.setPointerCapture?.(pointerId);
    setDragging(true);
    document.body.style.cursor = cursor;
    const move = (ev: PointerEvent) => onMove(ev.clientX - clientX, ev.clientY - clientY);
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      document.body.style.cursor = '';
      setDragging(false);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }, []);

  const setFloat = (r: Rect) => setPrefs((p) => ({ ...p, float: r }));
  const setDock = (w: number) => setPrefs((p) => ({ ...p, dock: clampDock(w, area) }));

  const onSeparatorKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: 32, ArrowRight: -32 }[e.key];
    if (!step) return;
    e.preventDefault();
    setDock(dock + step);
  };

  const button = (label: string, icon: ReactNode, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white/90 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      {icon}
    </button>
  );
  const actions = (
    <div className="flex shrink-0 items-center gap-0.5">
      {!narrow && (mode === 'dock'
        ? button('창으로 띄우기', <PictureInPicture2 className="h-4 w-4" />, () => choose('float'))
        : button('문항과 나란히', <PanelRight className="h-4 w-4" />, () => choose('dock')))}
      {mode === 'full'
        ? !narrow && button('원래 크기로', <Minimize2 className="h-4 w-4" />, restore)
        : button('크게 펼치기', <Maximize2 className="h-4 w-4" />, () => choose('full'))}
      {button('내려 두기', <Minus className="h-4 w-4" />, () => choose('min'))}
    </div>
  );

  const headerProps: HTMLAttributes<HTMLElement> = {
    onDoubleClick: (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (mode === 'full') restore(); else choose('full');
    },
    ...(mode === 'float' && {
      className: 'cursor-move touch-none select-none',
      onPointerDown: (e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        drag(e, 'move', (dx, dy) => setFloat(clampRect({ ...float, x: float.x + dx, y: float.y + dy }, area)));
      },
    }),
  };

  return (
    <>
      {mode === 'dock' && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="AI 작업 공간 폭 조절"
          aria-valuenow={Math.round(dock)}
          title="끌어서 폭 조절 · 더블클릭하면 기본 폭"
          onPointerDown={(e) => drag(e, 'col-resize', (dx) => setDock(dock - dx))}
          onDoubleClick={() => setDock(DOCK_DEFAULT)}
          onKeyDown={onSeparatorKey}
          className="group relative w-2 shrink-0 cursor-col-resize touch-none bg-border/60 transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none active:bg-primary/60"
        >
          <span className="absolute left-1/2 top-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/40 group-hover:bg-primary" />
        </div>
      )}
      <section
        ref={boxRef}
        aria-label="AI 작업 공간"
        data-mode={mode}
        className={cn(
          'min-h-0 flex-col',
          mode === 'min' ? 'hidden' : 'flex',
          mode === 'dock' && 'relative shrink-0',
          mode === 'full' && 'absolute inset-0 z-30',
          mode === 'float' && 'absolute z-30 overflow-hidden rounded-2xl shadow-2xl ring-1 ring-indigo-900/20',
        )}
        style={mode === 'dock' ? { width: dock } : mode === 'float' ? { left: float.x, top: float.y, width: float.w, height: float.h } : undefined}
      >
        {children({ actions, headerProps })}
        {mode === 'float' && HANDLES.map(({ edge, className }) => (
          <div
            key={edge}
            data-edge={edge}
            className={cn('absolute z-10 touch-none', className)}
            onPointerDown={(e) => drag(e, getComputedStyle(e.currentTarget).cursor, (dx, dy) => setFloat(resizeRect(float, edge, dx, dy, area)))}
          />
        ))}
      </section>
      {mode === 'min' && (
        <button
          type="button"
          onClick={() => setWanted(narrow ? 'full' : prefs.base)}
          className="absolute bottom-4 right-4 z-30 flex items-center gap-2 rounded-full bg-gradient-to-r from-indigo-700 to-violet-700 py-2.5 pl-3 pr-4 text-[13px] font-semibold text-white shadow-xl transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
          {busy ? 'AI 작업 중…' : unread ? 'AI 답변이 도착했습니다' : 'AI 작업 공간 열기'}
          {unread && !busy && <span className="h-2 w-2 rounded-full bg-amber-300" />}
        </button>
      )}
    </>
  );
}
