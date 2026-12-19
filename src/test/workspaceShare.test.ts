import { describe, expect, it } from 'vitest';
import {
  canDisposeSandbox, mergeTaskFiles, sharedSandboxCandidates, sharedWorkspaceNotice, workspaceGroupOf, type WorkspaceRow,
} from '../../supabase/functions/_shared/workspaceShare';

const row = (o: Partial<WorkspaceRow>): WorkspaceRow => ({
  id: 'a', question_id: 'q1', sandbox_id: 'sbx1', status: 'active', last_active_at: '2027-01-01T00:00:00Z',
  group: 'g', task_files: [], ...o,
});

describe('공유 작업 공간', () => {
  it('묶음 이름은 answer_key.meta.workspace_group, 없으면 문항 전용', () => {
    expect(workspaceGroupOf({ meta: { workspace_group: ' chain-1 ' } })).toBe('chain-1');
    expect(workspaceGroupOf({ meta: {} })).toBeNull();
    expect(workspaceGroupOf(null)).toBeNull();
    expect(workspaceGroupOf({ meta: { workspace_group: '' } })).toBeNull();
  });

  it('같은 묶음의 다른 문항 중 살아 있는 샌드박스만, 최근 순으로 한 번씩', () => {
    const rows = [
      row({ id: 'a', question_id: 'q1', sandbox_id: 'S', last_active_at: '2027-01-01T00:01:00Z' }),
      row({ id: 'b', question_id: 'q2', sandbox_id: 'S', last_active_at: '2027-01-01T00:05:00Z' }),
      row({ id: 'c', question_id: 'q3', sandbox_id: 'T', status: 'expired' }),
      row({ id: 'd', question_id: 'q4', sandbox_id: 'U', group: 'other' }),
      row({ id: 'e', question_id: 'q5', sandbox_id: null }),
      row({ id: 'f', question_id: 'q9', sandbox_id: 'V', last_active_at: '2027-01-01T00:00:30Z' }),
    ];
    const c = sharedSandboxCandidates(rows, 'g', 'q9');
    expect(c.map((r) => r.id)).toEqual(['b']); // S 는 한 번만, 자기 문항(q9)·만료·다른 묶음·샌드박스 없음 제외
    expect(sharedSandboxCandidates(rows, 'g', 'q1').map((r) => r.sandbox_id)).toEqual(['S', 'V']);
  });

  it('과제 자료는 묶음 문항들 것을 합친다(같은 경로는 뒤의 것)', () => {
    const a = [{ path: '/w/1.csv', bytes: 1, sha256: 'x' }];
    const b = [{ path: '/w/1.csv', bytes: 2, sha256: 'y' }, { path: '/w/2.md', bytes: 3, sha256: 'z' }];
    expect(mergeTaskFiles(a, b)).toEqual(b);
  });

  it('같은 샌드박스를 쓰는 다른 단계가 살아 있으면 끄지 않는다', () => {
    const rows = [row({ id: 'a', sandbox_id: 'S' }), row({ id: 'b', sandbox_id: 'S' })];
    expect(canDisposeSandbox('S', rows, 'a')).toBe(false);
    expect(canDisposeSandbox('S', [rows[0], { ...rows[1], status: 'closed' }], 'a')).toBe(true);
    expect(canDisposeSandbox('S', [rows[0]], 'a')).toBe(true);
  });

  it('응시자 안내: 앞 단계 파일이 남아 있고 AI 대화는 새로 시작한다', () => {
    expect(sharedWorkspaceNotice()).toContain('앞 단계에서 만든 파일');
    expect(sharedWorkspaceNotice()).toContain('새로 시작');
  });
});
