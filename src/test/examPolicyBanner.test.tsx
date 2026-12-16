import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ExamPolicyBanner from '@/components/exam/ExamPolicyBanner';

describe('문항 안내 배너', () => {
  it('작업형 문항은 외부 AI 도구를 안내한다', () => {
    render(<ExamPolicyBanner questionType="work_based" />);
    expect(screen.getByText('ChatGPT')).toBeInTheDocument();
  });

  it('AI 작업 공간 문항은 외부 AI 대신 작업 공간을 안내한다', () => {
    render(<ExamPolicyBanner questionType="work_based" inWorkspace />);
    expect(screen.queryByText('ChatGPT')).toBeNull();
    expect(screen.getByText(/오른쪽 AI 작업 공간의 AI를 사용하세요/)).toBeInTheDocument();
  });
});
