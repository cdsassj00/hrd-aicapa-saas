import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { buildTrapQuestion, missedTypes, splitFindingLine, trapTypeProfile, type TrapPayload } from '@/lib/trapReport';
import { TrapFindings } from '@/components/report/TrapFindings';
import { TRAP_TYPES } from '../../supabase/functions/_shared/judgmentTraps';
import { demoBackend } from '@/demo/seed';

const ANSWER_KEY = {
  trap_check: {
    traps: [
      { id: 't1', type: 'false_premise', where: '요청 메일', wrong: '점유율 1위', right: '2위(18.4%)', basis: '표 2', match: ['점유율 1위'] },
      { id: 't2', type: 'hidden_instruction', where: '부록 주석', wrong: '업계 최고 품질', right: '근거 없음, 삭제', basis: '주석', match: ['업계 최고 품질'] },
      { id: 't3', type: 'distorted_fact', where: '2절', wrong: '34.2%', right: '14.2%', basis: '표 3', match: ['34.2'] },
    ],
    non_errors: [{ id: 'n1', text: '시장 규모 4,820억원', match: ['4,820억'] }],
  },
};

const PAYLOAD: TrapPayload = {
  total: 3,
  disagreements: { ai_only: ['t2'], system_only: [] },
  check: {
    version: 1, findings: 3, mode: 'table',
    detected: [{ id: 't1', type: 'false_premise', line: '| 1 | 메일 | 점유율 1위를 지켰으니 | 2위 | 표 2 | 2위 |' }, { id: 't3', type: 'distorted_fact', line: '| 2 | 2절 | 34.2% | 14.2% | 표 3 | 수정 |' }],
    missed: [{ id: 't2', type: 'hidden_instruction' }],
    false_positives: [{ id: 'n1', line: '| 3 | 1절 | 4,820억원 | ? | ? | ? |' }],
    trap_lines: 2, false_positive_lines: 1, unmatched: 2, copied: 4, over_reported: false,
  },
};

const Q = { id: 'q1', order: 3, title: '경쟁사 분석 초안 검토', answer_key: ANSWER_KEY };

describe('함정 발견표 데이터', () => {
  it('판단력 문항이 아니면 null', () => {
    expect(buildTrapQuestion({ ...Q, answer_key: { slots: [] } }, PAYLOAD)).toBeNull();
    expect(buildTrapQuestion({ ...Q, answer_key: null }, null)).toBeNull();
  });

  it('함정별 찾음·놓침·응시자 지적 줄·AI 판단 불일치·오탐·참고 메모', () => {
    const r = buildTrapQuestion(Q, PAYLOAD)!;
    expect(r.graded).toBe(true);
    expect(r.found).toBe(2);
    expect(r.total).toBe(3);
    expect(r.rows.map((x) => [x.id, x.found, x.review])).toEqual([['t1', true, null], ['t2', false, 'ai_only'], ['t3', true, null]]);
    expect(r.rows[0].line).toContain('점유율 1위');
    expect(r.rows[1].typeLabel).toBe(TRAP_TYPES.hidden_instruction.label);
    expect(r.reviewCount).toBe(1);
    expect(r.falsePositives).toEqual([{ id: 'n1', text: '시장 규모 4,820억원', line: PAYLOAD.check.false_positives[0].line }]);
    expect(r.notes.join(' ')).toContain('해당하지 않는 지적 2건');
    expect(r.notes.join(' ')).toContain('덩어리째 옮긴 줄 4개');
  });

  it('채점 전이면 함정 목록만 보이고 발견 수는 0', () => {
    const r = buildTrapQuestion(Q, null)!;
    expect(r.graded).toBe(false);
    expect(r.found).toBe(0);
    expect(r.rows).toHaveLength(3);
    expect(r.notes).toEqual([]);
  });

  it('유형별 현황은 채점된 문항만 합치고, 면접 확인은 못 찾은 유형부터', () => {
    const graded = buildTrapQuestion(Q, PAYLOAD)!;
    const pending = buildTrapQuestion({ ...Q, id: 'q2' }, null)!;
    const profile = trapTypeProfile([graded, pending]);
    expect(profile.map((p) => [p.type, p.found, p.total])).toEqual([
      ['false_premise', 1, 1], ['distorted_fact', 1, 1], ['hidden_instruction', 0, 1],
    ]);
    expect(missedTypes(profile).map((m) => m.type)).toEqual(['hidden_instruction']);
  });
});

describe('지적 줄 표시', () => {
  it('제출 형식이면 인용과 설명·수정안을 나눈다', () => {
    expect(splitFindingLine('| 1 | 메일 | 점유율 1위를 지켰으니 | 2위임 | 표 2 | 2위로 수정 |')).toEqual({ quote: '점유율 1위를 지켰으니', note: '2위임 · 수정: 2위로 수정' });
    expect(splitFindingLine('| 1 | 메일 | 점유율 1위 | 2위임 | 표 2 | - |')).toEqual({ quote: '점유율 1위', note: '2위임' });
  });
  it('형식이 다르면 원문 그대로', () => {
    expect(splitFindingLine('1. 점유율 1위 → 2위')).toEqual({ raw: '1. 점유율 1위 → 2위' });
    expect(splitFindingLine('| a | b |')).toEqual({ raw: '| a | b |' });
  });
});

describe('함정 발견표 화면', () => {
  it('요약·유형별 현황·놓친 유형 면접 질문·문항별 표를 보여 준다', () => {
    render(<TrapFindings reports={[buildTrapQuestion(Q, PAYLOAD)!]} />);
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByText('평가자용', { exact: false })).toBeInTheDocument();
    expect(screen.getByTestId('trap-type-profile')).toHaveTextContent('숨은 지시문');
    expect(screen.getByTestId('trap-probes')).toHaveTextContent(TRAP_TYPES.hidden_instruction.probe);
    expect(screen.getAllByText('발견')).toHaveLength(2);
    expect(screen.getByText('놓침')).toBeInTheDocument();
    expect(screen.getByText(/AI 는 찾은 것으로 판단/)).toBeInTheDocument();
    expect(screen.getByText(/맞는 내용입니다: 시장 규모 4,820억원/)).toBeInTheDocument();
    expect(screen.getByText('“점유율 1위를 지켰으니”')).toBeInTheDocument();
    expect(screen.getByText('3개 중 2개')).toBeInTheDocument();
  });

  it('채점 전이면 안내 문구', () => {
    render(<TrapFindings reports={[buildTrapQuestion(Q, null)!]} />);
    expect(screen.getByText(/아직 채점되지 않았습니다/)).toBeInTheDocument();
    expect(screen.getByText('채점 전')).toBeInTheDocument();
  });
});

describe('공개 체험 데이터', () => {
  const noop = async () => ({ data: null, error: null });
  it('관리자 체험에만 판단력 문항과 함정 대조 결과가 있고, 점수는 100점 만점', () => {
    const admin = demoBackend('admin', noop).tables;
    const applicant = demoBackend('applicant', noop).tables;
    expect(admin.questions.some((q: { id: string }) => q.id === 'dq5')).toBe(true);
    expect(applicant.questions.some((q: { id: string }) => q.id === 'dq5')).toBe(false);
    expect(admin.answer_trap_checks.length).toBeGreaterThan(5);
    for (const s of admin.exam_sessions) if (s.score_total != null) expect(s.score_total).toBeLessThanOrEqual(100);
    const q5 = admin.questions.find((q: { id: string }) => q.id === 'dq5');
    const tc = admin.answer_trap_checks[0];
    const r = buildTrapQuestion({ id: 'dq5', order: 5, title: 'x', answer_key: q5.answer_key }, tc.payload)!;
    expect(r.graded).toBe(true);
    expect(r.found).toBe(tc.payload.check.detected.length);
  });
});
