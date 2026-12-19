// 에이전트 한 턴의 도구 반복 상한 — 한도에 걸려도 응시자가 지금까지 한 일을 듣고
// "계속"으로 이어 갈 수 있어야 한다(실제 응시에서 8회 한도에 걸려 결과 보고 없이 끊긴 일).
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../supabase/functions/_shared/ai.ts', () => ({ chatWithTools: vi.fn() }));
vi.mock('../../supabase/functions/_shared/sandbox.ts', () => ({
  MAX_FILE_BYTES: 1_000_000,
  SandboxPathError: class extends Error {},
  WORK_DIR: '/home/user/work',
}));

// 에이전트 모듈은 Deno 전용(Deno.env·npm: 지정자)이라 앱 tsc 가 따라 들어가면 안 된다 —
// 경로를 변수로 두고 동적으로 불러온다(vitest 는 위 vi.mock 을 그대로 적용한다).
const AI_MODULE = '../../supabase/functions/_shared/ai.ts';
const AGENT_MODULE = '../../supabase/functions/_shared/examAgent.ts';

type Chat = ReturnType<typeof vi.fn>;
let chat: Chat;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Deno 모듈이라 앱 타입으로 들여오지 않는다
let agent: any;
let MAX_TOOL_ROUNDS = 0;
let TURN_TIME_BUDGET_MS = 0;
const runTurn = (args: Record<string, unknown>) => agent.runTurn(args);

const toolTurn = (n: number) => ({
  content: null,
  toolCalls: [{ id: `c${n}`, name: 'run_command', rawArguments: JSON.stringify({ command: `echo ${n}` }) }],
  usage: { prompt: 10, completion: 5 },
  finishReason: 'tool_calls',
});
const textTurn = (text: string) => ({
  content: text, toolCalls: [], usage: { prompt: 10, completion: 5 }, finishReason: 'stop',
});

const sandbox = {
  id: 'sbx',
  runCommand: vi.fn(async () => ({ exitCode: 0, stdout: 'ok', stderr: '' })),
  writeFile: vi.fn(), writeBytes: vi.fn(), readFile: vi.fn(), listFiles: vi.fn(async () => []),
  downloadFile: vi.fn(), touch: vi.fn(), dispose: vi.fn(),
};

function recorder() {
  const events: Array<{ role: string; kind: string; content: Record<string, unknown> }> = [];
  return { events, record: async (role: string, kind: string, content: Record<string, unknown>) => { events.push({ role, kind, content }); } };
}

const ctx = { questionContent: '과제' };

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  chat = (await import(/* @vite-ignore */ AI_MODULE)).chatWithTools;
  agent = await import(/* @vite-ignore */ AGENT_MODULE);
  ({ MAX_TOOL_ROUNDS, TURN_TIME_BUDGET_MS } = agent);
});
beforeEach(() => { chat.mockReset(); });

describe('도구 반복 상한', () => {
  it('상한은 8회보다 넉넉하다(실무 과제는 탐색·작성·실행·검증에 10회 안팎이 든다)', () => {
    expect(MAX_TOOL_ROUNDS).toBeGreaterThanOrEqual(16);
  });

  it('상한에 걸리면 도구 없이 한 번 더 물어 지금까지 한 일을 보고한다', async () => {
    let n = 0;
    chat.mockImplementation(async (opts: { toolChoice?: string }) =>
      opts.toolChoice === 'none' ? textTurn('정제데이터.csv 를 만들었고 검증이 남았습니다.') : toolTurn(++n));
    const rec = recorder();
    const r = await runTurn({ ctx, history: [], userText: '정제해 줘', sandbox, recorder: rec });

    const toolRounds = chat.mock.calls.filter(([o]) => (o as { toolChoice?: string }).toolChoice !== 'none').length;
    expect(toolRounds).toBe(MAX_TOOL_ROUNDS);
    expect(r.truncated).toBe(true);
    expect(r.reply).toContain('정제데이터.csv');
    const notice = rec.events.find((e) => e.kind === 'notice');
    expect(notice?.content.reason).toBe('max_tool_rounds');
    expect(rec.events.at(-1)).toMatchObject({ role: 'assistant', kind: 'message' });
  });

  it('시간 예산을 넘기면 상한 전이라도 새 도구 사이클을 시작하지 않는다', async () => {
    let t = 0;
    let n = 0;
    chat.mockImplementation(async (opts: { toolChoice?: string }) => {
      t += TURN_TIME_BUDGET_MS / 2 + 1; // 한 번에 예산의 절반 넘게 걸리는 느린 사이클
      return opts.toolChoice === 'none' ? textTurn('여기까지 했습니다.') : toolTurn(++n);
    });
    const rec = recorder();
    const r = await runTurn({ ctx, history: [], userText: '분석해 줘', sandbox, recorder: rec, now: () => t });

    expect(n).toBe(2);
    expect(r.truncated).toBe(true);
    expect(rec.events.find((e) => e.kind === 'notice')?.content.reason).toBe('time_budget');
  });

  it('마무리 보고가 비거나 실패하면 "계속"으로 이어 가라고 안내한다', async () => {
    let n = 0;
    chat.mockImplementation(async (opts: { toolChoice?: string }) => {
      if (opts.toolChoice === 'none') throw new Error('AI 500');
      return toolTurn(++n);
    });
    const r = await runTurn({ ctx, history: [], userText: 'x', sandbox, recorder: recorder() });
    expect(r.truncated).toBe(true);
    expect(r.reply).toContain('계속');
  });

  it('상한 전에 끝나면 마무리 호출 없이 모델 답을 그대로 돌려준다', async () => {
    chat.mockResolvedValueOnce(toolTurn(1)).mockResolvedValueOnce(textTurn('완료했습니다.'));
    const r = await runTurn({ ctx, history: [], userText: 'x', sandbox, recorder: recorder() });
    expect(r).toMatchObject({ reply: '완료했습니다.', truncated: false });
    expect(chat).toHaveBeenCalledTimes(2);
  });

  it('시스템 지시에 도구 실행 한도와 묶어 실행하라는 안내가 있다', () => {
    const p: string = agent.systemPrompt(ctx);
    expect(p).toContain(`${MAX_TOOL_ROUNDS}회`);
  });
});
