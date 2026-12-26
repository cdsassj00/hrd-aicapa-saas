import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import CompositionSummaryPanel from '@/components/exam/CompositionSummaryPanel';
import { summarizeComposition, toCompositionItem } from '@/lib/questionComposition';

const mc = {
  id: 'q1', type: 'multiple_choice', points: 10, difficulty: 'easy',
  answer_key: { meta: { sector: 'common' } },
  question_competencies: [{ weight: 1, competencies: { code: 'CAP.E', name: '비판적 검증 역량' } }],
};
const wb = {
  id: 'q2', type: 'work_based', points: 30, difficulty: 'hard',
  answer_key: { meta: { sector: 'public', judgment_points: ['responsibility'] } },
  question_competencies: [{ weight: 1, competencies: { code: 'CAP.F', name: '개선 기획 역량' } }],
};
const summary = (...rows: unknown[]) => summarizeComposition(rows.map(toCompositionItem));

describe('CompositionSummaryPanel', () => {
  it('2문항 구성을 줄별로 보여주고 빈 축 경고를 낸다', () => {
    render(<CompositionSummaryPanel summary={summary(mc, wb)} />);
    expect(screen.getByText('구성 요약 — 2문항 · 40점')).toBeInTheDocument();
    expect(screen.getByText('판단·검증 1(25%)')).toBeInTheDocument();
    expect(screen.getByText('개선 기획 1(75%)')).toBeInTheDocument();
    expect(screen.getByText('과업 완수 0')).toBeInTheDocument();
    expect(screen.getByText('⚠ 맥락 설계·실행·자동화·과업 완수 축 문항이 없습니다')).toBeInTheDocument();
    expect(screen.getByText('객관식 1')).toBeInTheDocument();
    expect(screen.getByText('작업형 1')).toBeInTheDocument();
    expect(screen.getByText('공통 1')).toBeInTheDocument();
    expect(screen.getByText('공공 1')).toBeInTheDocument();
    expect(screen.getByText('민간 0')).toBeInTheDocument();
    expect(screen.getByText('하 1')).toBeInTheDocument();
    expect(screen.getByText('상 1')).toBeInTheDocument();
    expect(screen.getByText('공개·책임 1')).toBeInTheDocument();
    expect(screen.queryByText(/자료 대조/)).toBeNull();
  });

  it('판단 지점이 모두 0이면 그 줄을 생략한다', () => {
    render(<CompositionSummaryPanel summary={summary(mc)} />);
    expect(screen.queryByText('판단 지점')).toBeNull();
  });

  it('미분류와 같은 카드 중복 경고', () => {
    const card = (id: string) => ({ ...mc, id, answer_key: { meta: { sector: 'common', card: 'CTX-1' } } });
    const legacy = { id: 'o1', type: 'essay', points: 5, difficulty: 'medium', answer_key: {} };
    render(<CompositionSummaryPanel summary={summary(card('a'), card('b'), legacy)} />);
    expect(screen.getByText('⚠ 미분류(역량·분야 없음) 1문항')).toBeInTheDocument();
    expect(screen.getByText('⚠ 같은 설계 카드의 문항이 함께 들어 있습니다: CTX-1')).toBeInTheDocument();
  });

  it('배점 0이어도 NaN이 보이지 않는다', () => {
    const { container } = render(<CompositionSummaryPanel summary={summary({ ...mc, points: 0 })} />);
    expect(container.textContent).not.toContain('NaN');
    expect(screen.getByText('판단·검증 1(0%)')).toBeInTheDocument();
  });

  it('빈 요약은 안내 한 줄만', () => {
    const { container } = render(<CompositionSummaryPanel summary={summary()} />);
    expect(screen.getByText('구성 요약 — 0문항 · 0점')).toBeInTheDocument();
    expect(screen.getByText('문항을 고르면 구성이 보입니다')).toBeInTheDocument();
    expect(container.textContent).not.toContain('⚠');
    expect(screen.queryByText('역량 축')).toBeNull();
  });
});
