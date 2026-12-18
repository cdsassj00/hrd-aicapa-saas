import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InterviewGuide, ProcessProfile, EvidenceNotes } from '@/components/report/ReportInsightsPanel';
import type { ReportInsights } from '../../supabase/functions/_shared/reportInsights';

const ins: ReportInsights = {
  version: 1,
  turn_count: 3,
  turn_tags: [{ turn: 1, tags: ['delegate'] }, { turn: 2, tags: ['verify'] }, { turn: 3, tags: ['synthesize'] }],
  process_summary: '처음엔 통째로 맡겼다가 검산을 요구했다.',
  key_moments: [{ turn: 2, tag: 'verify', note: '합계 검산 요구' }],
  strengths: [{ text: '검산으로 오류를 찾았다', competency: '결과 검증', turn: 2 }],
  risks: [{ text: '정제 규칙을 설명하지 못했다', competency: '문제 정의', turn: null }],
  interview_questions: [{
    question: 'ROAS 9.8은 보고된 값입니다. 측정 기준을 확인하셨나요?', intent: '검증 습관', evidence: '턴 2',
    competency: '결과 검증', listen_for: ['측정 기준'], follow_up: '틀렸다면 무엇부터 바꾸나요?',
  }],
};

describe('리포트 심화 분석 화면', () => {
  it('면접 질문: 질문·근거·좋은 답 신호·꼬리 질문', () => {
    render(<InterviewGuide insights={ins} />);
    expect(screen.getByText('Q1')).toBeInTheDocument();
    expect(screen.getByText(/측정 기준을 확인하셨나요/)).toBeInTheDocument();
    expect(screen.getByText('측정 기준')).toBeInTheDocument();
    expect(screen.getByText(/무엇부터 바꾸나요/)).toBeInTheDocument();
  });
  it('사고 과정: 검증 비율·흐름·결정적 장면, 통째 위임은 주의 표시', () => {
    render(<ProcessProfile insights={ins} />);
    expect(screen.getByText('33%')).toBeInTheDocument();
    expect(screen.getByText(/합계 검산 요구/)).toBeInTheDocument();
    expect(screen.getAllByText('통째 위임')[0].className).toMatch(/amber/);
  });
  it('근거 노트: 턴 번호를 붙인다', () => {
    render(<EvidenceNotes strengths={ins.strengths} risks={ins.risks} />);
    expect(screen.getByText('턴 2')).toBeInTheDocument();
    expect(screen.getByText('면접에서 확인할 점')).toBeInTheDocument();
  });
});
