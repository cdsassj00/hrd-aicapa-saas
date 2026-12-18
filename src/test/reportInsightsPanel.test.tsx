import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InterviewGuide, ProcessProfile, EvidenceNotes, CompetencyJudgments } from '@/components/report/ReportInsightsPanel';
import type { ReportInsights } from '../../supabase/functions/_shared/reportInsights';

const ins: ReportInsights = {
  version: 2,
  turn_count: 3,
  turn_tags: [{ turn: 1, tags: ['delegate'] }, { turn: 2, tags: ['verify'] }, { turn: 3, tags: ['synthesize'] }],
  process_summary: '처음엔 통째로 맡겼다가 검산을 요구했다.',
  key_moments: [{ turn: 2, tag: 'verify', note: '합계 검산 요구' }],
  competency_judgments: [
    { code: 'CAP.E', level: 3, rationale: '주요 수치를 한 번 검산했다', evidence: [{ source: '대화', ref: '턴 2', text: '합계 검산 요구' }] },
  ],
  strengths: [{ text: '검산으로 오류를 찾았다', competency: 'CAP.E', ref: '턴 2' }],
  risks: [{ text: '정제 규칙을 설명하지 못했다', competency: 'CAP.B', ref: 'summary.md' }],
  interview: {
    goal: '결과물의 결론을 스스로 방어할 수 있는지',
    questions: [{
      type: 'ownership', competency: 'CAP.F', question: '보고서의 핵심 결론과 그 숫자가 나온 과정을 설명해 주세요.',
      why: 'summary.md 결론이 AI 초안과 거의 같음', probes: ['34.7%는 어떤 기준인가요?'],
      rubric: { strong: '기준과 한계를 스스로 설명', adequate: '결론만 설명', weak: 'AI가 계산했다고만 답함' },
    }],
  },
};

describe('리포트 심화 분석 화면', () => {
  it('면접 가이드: 목표·유형·질문·왜 묻나·꼬리 질문·답변 평가 기준', () => {
    render(<InterviewGuide insights={ins} />);
    expect(screen.getByText(/스스로 방어할 수 있는지/)).toBeInTheDocument();
    expect(screen.getByText('결과물 소유권 확인')).toBeInTheDocument();
    expect(screen.getByText('전략기획·커뮤니케이션 역량')).toBeInTheDocument();
    expect(screen.getByText(/34.7%는 어떤 기준/)).toBeInTheDocument();
    expect(screen.getByText('AI가 계산했다고만 답함')).toBeInTheDocument();
  });
  it('과정 판정: 역량 이름·수준·근거, 판정 기준 펼치기', () => {
    render(<CompetencyJudgments judgments={ins.competency_judgments} />);
    expect(screen.getByText('비판적 검증 역량')).toBeInTheDocument();
    expect(screen.getByLabelText('3단계 양호')).toBeInTheDocument();
    expect(screen.getByText('대화 · 턴 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /판정 기준/ }));
    expect(screen.getByText(/◀ 이 응시자/)).toBeInTheDocument();
  });
  it('사고 과정: 검증 비율·결정적 장면, 통째 위임은 주의 표시', () => {
    render(<ProcessProfile insights={ins} />);
    expect(screen.getByText('33%')).toBeInTheDocument();
    expect(screen.getByText(/합계 검산 요구/)).toBeInTheDocument();
    expect(screen.getAllByText('통째 위임')[0].className).toMatch(/amber/);
  });
  it('근거 노트: 역량 이름과 출처', () => {
    render(<EvidenceNotes strengths={ins.strengths} risks={ins.risks} />);
    expect(screen.getByText(/비판적 검증 역량 · 턴 2/)).toBeInTheDocument();
    expect(screen.getByText('면접에서 확인할 점')).toBeInTheDocument();
  });
});
