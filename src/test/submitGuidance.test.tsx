// 작업 폴더에는 AI가 만든 중간 파일(코드·임시 파일)도 함께 보인다 — 일부러다.
// 최종 결과물을 골라 내는 판단도 역량이므로 걸러 주지 않고, 대신 그 사실을 분명히 안내한다.
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import SubmitPickerView from '@/components/exam/SubmitPickerView';
import { FINAL_ONLY_NOTICE, greetingSubmitLine } from '@/components/exam/submitGuidance';

const W = '/home/user/work';
const f = (name: string, extra: Record<string, unknown> = {}) =>
  ({ path: `${W}/${name}`, name, bytes: 100, isDir: false, ...extra });

describe('최종 결과물만 제출 안내', () => {
  it('제출 후보가 있으면 중간 작업 파일이 섞여 있다고 알리고 최종 결과물만 고르라고 한다', () => {
    render(<SubmitPickerView files={[f('clean.py'), f('summary_tmp.json'), f('정제데이터.csv')]} submitted={[]} busyPath={null} onToggle={() => {}} />);
    expect(screen.getByText(FINAL_ONLY_NOTICE)).toBeInTheDocument();
    expect(FINAL_ONLY_NOTICE).toContain('중간 작업 파일');
    expect(FINAL_ONLY_NOTICE).toContain('최종 결과물');
    // 중간 파일도 걸러 내지 않고 그대로 보여 준다(고르는 판단은 응시자 몫)
    expect(screen.getByText('clean.py')).toBeInTheDocument();
    expect(screen.getByText('summary_tmp.json')).toBeInTheDocument();
  });

  it('아직 만든 파일이 없으면 안내 대신 빈 목록 설명만 보인다', () => {
    render(<SubmitPickerView files={[f('자료.csv', { task_material: true })]} submitted={[]} busyPath={null} onToggle={() => {}} />);
    expect(screen.queryByText(FINAL_ONLY_NOTICE)).toBeNull();
    expect(screen.getByText(/아직 만든 결과물이 없습니다/)).toBeInTheDocument();
  });

  it('작업 공간 첫 안내에도 같은 취지를 넣는다', () => {
    expect(greetingSubmitLine()).toContain('중간 작업 파일');
    expect(greetingSubmitLine()).toContain('[제출]');
  });
});
