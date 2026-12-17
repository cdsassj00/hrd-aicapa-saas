import { describe, it, expect } from 'vitest';
import { inviteLabel, joinLabel } from '@/lib/monitorSummary';

describe('모니터링 요약 표기', () => {
  it('초대가 없으면 "N/0명" 대신 접속 인원만', () => {
    expect(inviteLabel(0)).toBe('초대 없음');
    expect(joinLabel(5, 0)).toBe('5명');
  });
  it('초대가 있으면 접속/초대와 비율', () => {
    expect(inviteLabel(20)).toBe('20명');
    expect(joinLabel(18, 20)).toBe('18/20명 (90%)');
  });
});
