import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  isUnmodifiedTaskFile, markTaskFiles, readTaskFiles, taskFilesNotice,
} from '../../supabase/functions/_shared/taskFiles';

const W = '/home/user/work';
const task = [
  { path: `${W}/sales_2026.csv`, bytes: 7597, sha256: 'aaa' },
  { path: `${W}/결과물_규격.md`, bytes: 1025, sha256: 'bbb' },
];

describe('과제 자료 구분(_shared/taskFiles)', () => {
  it('열 때 받은 파일(경로·크기 같음)만 과제 자료로 표시한다', () => {
    const marked = markTaskFiles([
      { path: `${W}/sales_2026.csv`, name: 'sales_2026.csv', bytes: 7597, isDir: false },
      { path: `${W}/결과물_규격.md`, name: '결과물_규격.md', bytes: 2000, isDir: false }, // 고쳐 씀
      { path: `${W}/chart.png`, name: 'chart.png', bytes: 300, isDir: false },
      { path: `${W}/out`, name: 'out', bytes: 0, isDir: true },
    ], task);
    expect(marked.map((f) => f.task_material)).toEqual([true, false, false, false]);
  });

  it('제출 거부는 경로와 해시가 모두 같을 때만', () => {
    expect(isUnmodifiedTaskFile(`${W}/sales_2026.csv`, 'aaa', task)).toBe(true);
    expect(isUnmodifiedTaskFile(`${W}/sales_2026.csv`, 'changed', task)).toBe(false);
    expect(isUnmodifiedTaskFile(`${W}/chart.png`, 'aaa', task)).toBe(false);
  });

  it('옛 작업 공간(스냅숏 없음)·잘못된 값은 빈 목록', () => {
    expect(readTaskFiles({})).toEqual([]);
    expect(readTaskFiles(null)).toEqual([]);
    expect(readTaskFiles({ task_files: [{ path: 1 }] })).toEqual([]);
    expect(readTaskFiles({ task_files: task })).toEqual(task);
  });

  it('첫 안내 문구', () => {
    expect(taskFilesNotice(2)).toBe('과제 자료 2개가 작업 폴더에 준비되어 있습니다.');
    expect(taskFilesNotice(0)).toBe('');
  });
});

// ── 화면: AI 작업 공간에는 제출 버튼이 없고, [제출] 칸에서만 고른다 ──
const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));
const toastApi = { toast: vi.fn() };
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toastApi }));

import ExamAgentPanel from '@/components/exam/ExamAgentPanel';
import AgentSubmitPicker from '@/components/exam/AgentSubmitPicker';

const listed = [
  { path: `${W}/sales_2026.csv`, name: 'sales_2026.csv', bytes: 7597, isDir: false, task_material: true },
  { path: `${W}/결과물_규격.md`, name: '결과물_규격.md', bytes: 1025, isDir: false, task_material: true },
  { path: `${W}/chart.png`, name: 'chart.png', bytes: 300, isDir: false, task_material: false },
];

beforeEach(() => {
  // jsdom 에는 scrollTo 가 없다(패널이 새 메시지마다 아래로 굴린다)
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  invoke.mockReset();
  toastApi.toast.mockReset();
});

describe('AI 작업 공간 — 작업 폴더', () => {
  it('과제 자료 표시·첫 안내가 나오고 제출 버튼은 없다. 파일 목록을 부모에 알린다', async () => {
    invoke.mockImplementation(async (_fn: string, opts: { body: { action: string } }) => {
      if (opts.body.action === 'start') return { data: { agent_id: 'ag1', task_files: 2 }, error: null };
      if (opts.body.action === 'files') return { data: { files: listed }, error: null };
      return { data: {}, error: null };
    });
    const onFiles = vi.fn();
    render(<ExamAgentPanel sessionId="s1" questionId="q1" onFilesChange={onFiles} />);
    fireEvent.click(await screen.findByRole('button', { name: /작업 공간 열기/ }));
    expect(await screen.findByText(/과제 자료 2개가 작업 폴더에 준비되어 있습니다/)).toBeInTheDocument();
    expect(await screen.findAllByText('과제 자료')).toHaveLength(2);
    expect(screen.getByText(/제출은 문항 아래/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^제출$/ })).toBeNull();
    await waitFor(() => expect(onFiles).toHaveBeenLastCalledWith(listed, 'q1'));
  });

  it('문항을 옮겨도 대화가 남고, 늦게 온 답은 물어본 문항에 붙는다', async () => {
    let reply: (v: unknown) => void = () => {};
    invoke.mockImplementation((_fn: string, opts: { body: { action: string; question_id: string } }) => {
      if (opts.body.action === 'start') return Promise.resolve({ data: { agent_id: `ag-${opts.body.question_id}` }, error: null });
      if (opts.body.action === 'chat') return new Promise((r) => { reply = r; });
      return Promise.resolve({ data: { files: [] }, error: null });
    });
    const { rerender } = render(<ExamAgentPanel sessionId="s1" questionId="q1" />);
    fireEvent.click(await screen.findByRole('button', { name: /작업 공간 열기/ }));
    const box = await screen.findByPlaceholderText('AI에게 지시할 내용을 입력하세요');
    fireEvent.change(box, { target: { value: '1번 문항 질문' } });
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));

    // 답을 기다리는 사이 다른 작업형 문항으로
    rerender(<ExamAgentPanel sessionId="s1" questionId="q2" />);
    expect(screen.queryByText('1번 문항 질문')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /작업 공간 열기/ }));
    await screen.findByPlaceholderText('AI에게 지시할 내용을 입력하세요');
    await act(async () => { reply({ data: { reply: '1번 문항 답변' }, error: null }); });
    expect(screen.queryByText('1번 문항 답변')).toBeNull();

    // 작업 공간이 없는 문항을 거쳐 돌아와도 그대로다
    rerender(<ExamAgentPanel sessionId="s1" questionId="q3" active={false} />);
    expect(screen.queryByLabelText('AI 작업 공간')).toBeNull();
    rerender(<ExamAgentPanel sessionId="s1" questionId="q1" />);
    expect(screen.getByText('1번 문항 질문')).toBeInTheDocument();
    expect(screen.getByText('1번 문항 답변')).toBeInTheDocument();
  });
});

describe('[제출] 칸 — 결과물 고르기', () => {
  it('과제 자료는 후보에 없고, 체크하면 submit·끄면 unsubmit', async () => {
    invoke.mockImplementation(async (_fn: string, opts: { body: { action: string } }) => {
      if (opts.body.action === 'submitted') return { data: { paths: [] }, error: null };
      return { data: { ok: true }, error: null };
    });
    const onChange = vi.fn();
    const { rerender } = render(
      <AgentSubmitPicker sessionId="s1" questionId="q1" files={listed} submitted={[]} onSubmittedChange={onChange} />,
    );
    expect(screen.queryByText('sales_2026.csv')).toBeNull();
    expect(screen.queryByText('결과물_규격.md')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'chart.png 제출' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('exam-agent', expect.objectContaining({
      body: expect.objectContaining({ action: 'submit', path: `${W}/chart.png`, session_id: 's1', question_id: 'q1' }),
    })));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([`${W}/chart.png`]));

    rerender(<AgentSubmitPicker sessionId="s1" questionId="q1" files={listed} submitted={[`${W}/chart.png`]} onSubmittedChange={onChange} />);
    expect(screen.getByText('제출됨')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'chart.png 제출' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('exam-agent', expect.objectContaining({
      body: expect.objectContaining({ action: 'unsubmit', path: `${W}/chart.png` }),
    })));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([]));
  });

  it('서버가 거부하면(과제 자료 그대로 제출 등) 제출 상태를 바꾸지 않고 알린다', async () => {
    invoke.mockImplementation(async (_fn: string, opts: { body: { action: string } }) => {
      if (opts.body.action === 'submitted') return { data: { paths: [] }, error: null };
      return { data: { error: '과제 자료는 그대로 제출할 수 없습니다.' }, error: null };
    });
    const onChange = vi.fn();
    render(<AgentSubmitPicker sessionId="s1" questionId="q1" files={listed} submitted={[]} onSubmittedChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'chart.png 제출' }));
    await waitFor(() => expect(toastApi.toast).toHaveBeenCalledWith(expect.objectContaining({ title: '제출하지 못했습니다' })));
    expect(onChange).not.toHaveBeenCalledWith([`${W}/chart.png`]);
  });

  it('작업 공간을 다시 열기 전에도 이미 제출한 결과물은 보인다', async () => {
    invoke.mockResolvedValue({ data: { paths: [] }, error: null });
    render(<AgentSubmitPicker sessionId="s1" questionId="q1" files={[]} submitted={[`${W}/report.xlsx`]} onSubmittedChange={vi.fn()} />);
    expect(screen.getByText('report.xlsx')).toBeInTheDocument();
    expect(screen.getByText('제출됨')).toBeInTheDocument();
  });
});
