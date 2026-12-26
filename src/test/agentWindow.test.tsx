// AI 작업 공간 창 — 배치 계산과, 모드를 바꿔도 대화(안에 든 화면)가 다시 만들어지지 않는지
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { clampDock, clampRect, defaultFloat, effectiveMode, parsePrefs, resizeRect, DOCK_DEFAULT, DOCK_MIN, FLOAT_MIN_W, QUESTION_MIN } from '@/lib/agentWindow';
import AgentWorkspaceFrame from '@/components/exam/AgentWorkspaceFrame';

const area = { w: 1200, h: 700 };

describe('배치 계산', () => {
  it('나란히: 문항 칸을 남기는 데까지 넓힐 수 있다(예전 760px 상한 없음)', () => {
    expect(clampDock(5000, area)).toBe(1200 - QUESTION_MIN);
    expect(clampDock(10, area)).toBe(DOCK_MIN);
  });
  it('띄운 창은 영역 밖으로 나가지 않는다', () => {
    expect(clampRect({ x: 900, y: -50, w: 600, h: 500 }, area)).toEqual({ x: 600, y: 0, w: 600, h: 500 });
    const d = defaultFloat(area);
    expect(d.x + d.w).toBeLessThanOrEqual(area.w);
    expect(d.y + d.h).toBeLessThanOrEqual(area.h);
  });
  it('왼쪽 위를 끌면 오른쪽 아래는 제자리, 최소 크기에서 멈춘다', () => {
    const r = { x: 400, y: 100, w: 600, h: 500 };
    const bigger = resizeRect(r, 'nw', -100, -50, area);
    expect(bigger).toEqual({ x: 300, y: 50, w: 700, h: 550 });
    const smaller = resizeRect(r, 'w', 9999, 0, area);
    expect(smaller.w).toBe(FLOAT_MIN_W);
    expect(smaller.x + smaller.w).toBe(1000);
    expect(resizeRect(r, 'e', 9999, 0, area)).toEqual({ ...r, w: 800 });
  });
  it('좁은 화면은 내려 두기 ↔ 크게만 쓴다', () => {
    const small = { w: 600, h: 700 };
    expect(effectiveMode('dock', small)).toBe('min');
    expect(effectiveMode('full', small)).toBe('full');
    expect(effectiveMode('dock', { w: 0, h: 0 })).toBe('dock');
  });
  it('저장값이 깨졌거나 예전 형식이어도 열린다', () => {
    expect(parsePrefs('{깨짐', null)).toEqual({ base: 'dock', dock: DOCK_DEFAULT, float: null });
    expect(parsePrefs(null, '600').dock).toBe(600);
    expect(parsePrefs('{"base":"float","dock":500,"float":{"x":1,"y":2,"w":400,"h":"x"}}')).toEqual({ base: 'float', dock: 500, float: null });
  });
});

function Chat() {
  const [n, setN] = useState(0);
  return <button type="button" onClick={() => setN(n + 1)}>대화 {n}</button>;
}
const frame = (props: { questionId?: string; replies?: number; busy?: boolean } = {}) => (
  <AgentWorkspaceFrame questionId={props.questionId ?? 'q1'} replies={props.replies ?? 1} busy={props.busy ?? false}>
    {({ actions, headerProps }) => <div><header {...headerProps}>머리띠{actions}</header><Chat /></div>}
  </AgentWorkspaceFrame>
);
const mode = () => screen.getByLabelText('AI 작업 공간').getAttribute('data-mode');
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name, hidden: true }));

describe('창 모드', () => {
  beforeEach(() => localStorage.clear());

  it('띄우기·크게·내리기를 오가도 대화가 그대로다', () => {
    render(frame());
    click('대화 0');
    for (const [name, m] of [['창으로 띄우기', 'float'], ['크게 펼치기', 'full'], ['원래 크기로', 'float'], ['내려 두기', 'min'], ['AI 작업 공간 열기', 'float'], ['문항과 나란히', 'dock']]) {
      click(name);
      expect(mode()).toBe(m);
      expect(screen.getByText('대화 1')).toBeInTheDocument();
    }
  });

  it('내려 둔 동안 답이 오면 버튼이 알려 준다', () => {
    const { rerender } = render(frame({ busy: true }));
    click('내려 두기');
    expect(screen.getByRole('button', { name: 'AI 작업 중…' })).toBeInTheDocument();
    rerender(frame({ replies: 2 }));
    expect(screen.getByRole('button', { name: 'AI 답변이 도착했습니다' })).toBeInTheDocument();
  });

  it('다음 문항으로 가면 문항을 가리는 크게 펼치기는 풀린다', () => {
    const { rerender } = render(frame());
    click('크게 펼치기');
    rerender(frame({ questionId: 'q2' }));
    expect(mode()).toBe('dock');
  });

  it('고른 배치를 기억하고, 경계선은 방향키로도 움직인다', () => {
    const { unmount } = render(frame());
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' });
    click('창으로 띄우기');
    unmount();
    render(frame());
    expect(mode()).toBe('float');
    expect(JSON.parse(localStorage.getItem('exam.agentWindow')!).dock).toBe(DOCK_DEFAULT + 32);
  });
});
