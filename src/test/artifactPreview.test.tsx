import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  previewKind, previewAllowed, isVisionImage, bytesToBase64, toDataUrl, slotFilePaths, slotFileName, PREVIEW_LIMITS,
} from '../../supabase/functions/_shared/artifactPreview';
import {
  buildWorkGradingMessages, summarizeArtifacts, askWithImageFallback,
} from '../../supabase/functions/_shared/workGrading';
import { ArtifactPreviewBody } from '@/components/exam/ArtifactPreview';

beforeAll(() => {
  // jsdom 에는 object URL 이 없다
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:test');
  globalThis.URL.revokeObjectURL = vi.fn();
  // jsdom 요소에는 scrollTo 가 없다(대화 로그 자동 스크롤)
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
});

const enc = (s: string) => new TextEncoder().encode(s);

describe('미리보기 규칙', () => {
  it('형식 분류', () => {
    expect(previewKind('out/chart.PNG')).toBe('image');
    expect(previewKind('report.html')).toBe('html');
    expect(previewKind('summary.csv')).toBe('text');
    expect(previewKind('a.pdf')).toBe('pdf');
    expect(previewKind('book.xlsx')).toBe('none');
    expect(previewKind('noext')).toBe('none');
  });
  it('크기 한도와 미지원 형식', () => {
    expect(previewAllowed('c.png', 100)).toEqual({ ok: true, kind: 'image' });
    expect(previewAllowed('c.png', PREVIEW_LIMITS.image + 1)).toEqual({ ok: false, reason: 'too_large' });
    expect(previewAllowed('c.xlsx', 1)).toEqual({ ok: false, reason: 'unsupported' });
  });
  it('비전 채점 대상은 래스터 이미지만(SVG 는 텍스트로)', () => {
    expect(isVisionImage('chart.png')).toBe(true);
    expect(isVisionImage('chart.webp')).toBe(true);
    expect(isVisionImage('chart.svg')).toBe(false);
    expect(isVisionImage('data.csv')).toBe(false);
  });
  it('base64·data URL(큰 배열도)', () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 256);
    expect(atob(bytesToBase64(big)).length).toBe(200_000);
    expect(toDataUrl('c.png', enc('hi'))).toBe('data:image/png;base64,aGk=');
  });
  it('제출 슬롯 값에서 이 세션의 업로드 파일만', () => {
    const v = { a: 's1/slots/q/a_1_n-xx.png', b: ['s1/slots/q/b.csv', 'https://evil/x.png'], c: 'other/slots/q/x.png', d: 's1/slots/../x', e: 3 };
    expect(slotFilePaths(v, 's1')).toEqual(['s1/slots/q/a_1_n-xx.png', 's1/slots/q/b.csv']);
    expect(slotFilePaths(null, 's1')).toEqual([]);
  });
  it('슬롯 업로드 파일 이름 복원', () => {
    const b64 = btoa(String.fromCharCode(...enc('매출 차트.png'))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(slotFileName(`s/slots/q/slot_1_n-${b64}.png`)).toBe('매출 차트.png');
    expect(slotFileName('s/slots/q/plain.csv')).toBe('plain.csv');
  });
});

describe('이미지 채점 프롬프트', () => {
  const base = { question: 'Q', slots: [{ id: 'chart', label: '차트', max_score: 5 }], answerKey: {}, answerText: '', eventsText: 'E', artifactsText: 'A' };
  it('이미지가 없으면 기존처럼 문자열 본문', () => {
    const m = buildWorkGradingMessages(base);
    expect(typeof m[1].content).toBe('string');
    expect(m[0].content).toContain('첨부 이미지');   // 채점 원칙에 이미지 확인 규칙
  });
  it('이미지가 있으면 텍스트 + [첨부 이미지 n] 이름표 + image_url', () => {
    const m = buildWorkGradingMessages({ ...base, images: [{ path: 'chart.png', dataUrl: 'data:image/png;base64,AAA' }] });
    const parts = m[1].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(parts[0]).toMatchObject({ type: 'text' });
    expect(parts[1]).toEqual({ type: 'text', text: '[첨부 이미지 1] chart.png' });
    expect(parts[2]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA', detail: 'high' } });
  });
  it('산출물 목록에서 첨부 이미지를 가리킨다', () => {
    const t = summarizeArtifacts([{ path: 'chart.png', bytes: 10, imageIndex: 1 }, { path: 'b.xlsx', bytes: 5 }, { path: 'x.csv', bytes: 3, text: 'a,b', source: 'slot' }]);
    expect(t).toContain('[첨부 이미지 1] 로 직접 확인');
    expect(t).toContain('바이너리');
    expect(t).toContain('제출 슬롯 업로드');
  });
});

describe('이미지 거부 시 텍스트 채점으로 대체', () => {
  it('이미지 없음 → 한 번만, 표시 없음', async () => {
    const ask = vi.fn(async () => '{}');
    expect(await askWithImageFallback(ask, 0, () => false)).toEqual({ raw: '{}', note: '' });
    expect(ask).toHaveBeenCalledWith(false);
  });
  it('이미지 채점 성공 → "직접 보고 채점" 표시', async () => {
    const r = await askWithImageFallback(async () => 'ok', 2, () => false);
    expect(r.note).toContain('첨부 이미지 2개를 직접 보고 채점');
  });
  it('모델이 이미지를 거부 → 텍스트로 재채점 + 채점자 확인 필요', async () => {
    const ask = vi.fn(async (withImages: boolean) => { if (withImages) throw new Error('AI 400: image_url not supported'); return 'text-only'; });
    const r = await askWithImageFallback(ask, 1, () => false);
    expect(r.raw).toBe('text-only');
    expect(r.note).toContain('채점자 확인 필요');
    expect(ask.mock.calls).toEqual([[true], [false]]);
  });
  it('한도 초과 같은 치명 오류는 재시도하지 않음', async () => {
    const ask = vi.fn(async () => { throw new Error('429'); });
    await expect(askWithImageFallback(ask, 1, () => true)).rejects.toThrow('429');
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('미리보기 화면', () => {
  it('이미지는 img', () => {
    render(<ArtifactPreviewBody source={{ name: 'chart.png', bytes: enc('x') }} />);
    expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:test');
  });
  it('HTML 은 격리된 iframe(스크립트만 허용, 같은 출처 권한 없음)', () => {
    const { container } = render(<ArtifactPreviewBody source={{ name: 'r.html', bytes: enc('<h1>hi</h1>') }} />);
    const f = container.querySelector('iframe')!;
    expect(f.getAttribute('sandbox')).toBe('allow-scripts');
    expect(f.getAttribute('srcdoc')).toBe('<h1>hi</h1>');
  });
  it('CSV 는 텍스트(긴 파일은 앞부분만)', () => {
    const csv = Array.from({ length: 500 }, (_, i) => `row${i},1`).join('\n');
    render(<ArtifactPreviewBody source={{ name: 'd.csv', bytes: enc(csv) }} />);
    expect(screen.getByText(/row0,1/)).toBeInTheDocument();
    expect(screen.getByText(/앞 400줄만 표시/)).toBeInTheDocument();
  });
  it('미지원 형식은 안내', () => {
    render(<ArtifactPreviewBody source={{ name: 'b.xlsx', bytes: enc('x') }} />);
    expect(screen.getByText(/미리보기를 지원하지 않습니다/)).toBeInTheDocument();
  });
});

// ── 응시 화면: 작업 폴더 "보기" → exam-agent preview → 미리보기 창 / "받기" → exam-agent download ──
const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));
const toastApi = { toast: vi.fn() };
vi.mock('@/hooks/use-toast', () => ({ useToast: () => toastApi }));

import ExamAgentPanel from '@/components/exam/ExamAgentPanel';

describe('응시 화면 미리보기', () => {
  it('작업 폴더 보기 → preview 액션 → 창에 표시(창에서 내려받기 가능)', async () => {
    invoke.mockImplementation(async (_fn: string, opts: { body: { action: string } }) => {
      const a = opts.body.action;
      if (a === 'start') return { data: { agent_id: 'ag1', files: [{ path: '/home/user/work/chart.png', name: 'chart.png', bytes: 3, isDir: false }, { path: '/home/user/work/book.xlsx', name: 'book.xlsx', bytes: 3, isDir: false }] }, error: null };
      if (a === 'files') return { data: { files: [{ path: '/home/user/work/chart.png', name: 'chart.png', bytes: 3, isDir: false }, { path: '/home/user/work/book.xlsx', name: 'book.xlsx', bytes: 3, isDir: false }] }, error: null };
      if (a === 'preview') return { data: { ok: true, name: 'chart.png', kind: 'image', content_base64: btoa('png') }, error: null };
      return { data: {}, error: null };
    });
    render(<ExamAgentPanel sessionId="s1" questionId="q1" />);
    const startBtn = await screen.findByRole('button', { name: /작업 공간 열기|시작/ });
    fireEvent.click(startBtn);
    const viewBtns = await screen.findAllByRole('button', { name: /보기/ });
    expect(viewBtns).toHaveLength(1);                       // xlsx 에는 보기 버튼 없음
    fireEvent.click(viewBtns[0]);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('exam-agent', expect.objectContaining({
      body: expect.objectContaining({ action: 'preview', path: '/home/user/work/chart.png', session_id: 's1', question_id: 'q1' }),
    })));
    expect(await screen.findByRole('img', { name: 'chart.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '내려받기' })).toBeInTheDocument();
  });

  it('작업 폴더 받기 → download 액션(형식 제한 없음, xlsx 도) → 파일 저장', async () => {
    invoke.mockReset();
    const files = [{ path: '/home/user/work/book.xlsx', name: 'book.xlsx', bytes: 3, isDir: false }];
    invoke.mockImplementation(async (_fn: string, opts: { body: { action: string } }) => {
      const a = opts.body.action;
      if (a === 'start') return { data: { agent_id: 'ag1', files }, error: null };
      if (a === 'files') return { data: { files }, error: null };
      if (a === 'download') return { data: { ok: true, name: 'book.xlsx', content_base64: btoa('xls') }, error: null };
      return { data: {}, error: null };
    });
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<ExamAgentPanel sessionId="s1" questionId="q1" />);
    fireEvent.click(await screen.findByRole('button', { name: /작업 공간 열기|시작/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'book.xlsx 내려받기' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('exam-agent', expect.objectContaining({
      body: expect.objectContaining({ action: 'download', path: '/home/user/work/book.xlsx', session_id: 's1', question_id: 'q1' }),
    })));
    await waitFor(() => expect(clicked).toHaveBeenCalled());
    clicked.mockRestore();
  });
});
