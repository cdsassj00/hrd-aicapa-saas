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
};

describe('리포트 심화 분석 화면', () => {
  it('면접 가이드: 범용 질문 은행에서 고르고, 낮은 판정은 보완 확인 이유를 붙인다', () => {
    render(<InterviewGuide judgments={[{ code: 'CAP.E', level: 2, rationale: '', evidence: [{ source: '대화', ref: '턴 4', text: 'x' }] }]} />);
    expect(screen.getByText(/새로 익힌 AI 도구나 기능/)).toBeInTheDocument();
    expect(screen.getByText(/외부 AI 서비스에 넣어도 되는지/)).toBeInTheDocument();
    expect(screen.getByText(/그럴듯하지만 틀린 답/)).toBeInTheDocument();
    expect(screen.getAllByText('보완 확인').length).toBeGreaterThan(0);
    expect(screen.getByText(/턴 4/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /질문 은행 전체 보기/ }));
    expect(screen.getByTestId('interview-bank')).toBeInTheDocument();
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
