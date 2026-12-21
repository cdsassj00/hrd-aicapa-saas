import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  examQuestions: { data: [] as any, error: null as any },
  questions: { data: [] as any, error: null as any },
  calls: [] as string[],
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      state.calls.push(table);
      const result = () => (table === 'exam_questions' ? state.examQuestions : state.questions);
      const chain: any = {
        select: () => chain,
        eq: () => Promise.resolve(result()),
        in: () => Promise.resolve(result()),
      };
      return chain;
    },
  },
}));

import ExamCompositionButton from '@/components/exam/ExamCompositionButton';

beforeEach(() => {
  state.calls = [];
  state.examQuestions = { data: [], error: null };
  state.questions = { data: [], error: null };
});

describe('ExamCompositionButton', () => {
  it('열기 전에는 조회하지 않고, 누르면 구성 요약을 보여 준다', async () => {
    state.examQuestions = { data: [{ question_id: 'q1', order_num: 1 }], error: null };
    state.questions = {
      data: [{ id: 'q1', question_type: 'multiple_choice', difficulty: 'easy', max_score: 10, answer_key: {}, question_competencies: [] }],
      error: null,
    };
    render(<ExamCompositionButton examId="e1" />);
    expect(state.calls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /구성/ }));
    expect(await screen.findByText('구성 요약 — 1문항 · 10점')).toBeTruthy();
  });

  it('문항이 0개면 안내 문구를 보이고 questions를 조회하지 않는다', async () => {
    render(<ExamCompositionButton examId="e1" />);
    fireEvent.click(screen.getByRole('button', { name: /구성/ }));
    expect(await screen.findByText('문항을 고르면 구성이 보입니다')).toBeTruthy();
    expect(state.calls).not.toContain('questions');
  });

  it('조회 오류면 실패 문구를 보인다', async () => {
    state.examQuestions = { data: null, error: { message: 'x' } };
    render(<ExamCompositionButton examId="e1" />);
    fireEvent.click(screen.getByRole('button', { name: /구성/ }));
    await waitFor(() => expect(screen.getByText('구성을 불러오지 못했습니다')).toBeTruthy());
  });
});
