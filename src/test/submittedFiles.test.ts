import { describe, expect, it } from 'vitest';
import { artifactLabel, relativeWorkPath, submittedStorageKey, WORK_DIR } from '../../supabase/functions/_shared/submittedFiles';

const SESSION = '11111111-2222-3333-4444-555555555555';
const hash = (s: string) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(12, '0');

describe('제출 파일 저장 경로', () => {
  it('다른 문항에서 같은 이름을 내도 경로가 겹치지 않는다(판단력 문항 공통 검토결과.md)', () => {
    const a = submittedStorageKey(SESSION, 'question-a', '검토결과.md', hash('검토결과.md'));
    const b = submittedStorageKey(SESSION, 'question-b', '검토결과.md', hash('검토결과.md'));
    expect(a).not.toBe(b);
  });

  it('같은 문항 안에서 길이가 같은 한글 이름끼리도 겹치지 않는다', () => {
    // 예전 방식에서는 둘 다 "___.md" 가 됐다
    const a = submittedStorageKey(SESSION, 'q', '보고서.md', hash('보고서.md'));
    const b = submittedStorageKey(SESSION, 'q', '결과물.md', hash('결과물.md'));
    expect(a).not.toBe(b);
  });

  it('첫 폴더는 세션(버킷 정책), 키는 ASCII 만, 확장자는 남긴다', () => {
    const k = submittedStorageKey(SESSION, 'q-1', 'out/차트 1.png', 'abcdef0123456789');
    expect(k.split('/')[0]).toBe(SESSION);
    expect(k).toMatch(/^[\w./-]+$/);
    expect(k.startsWith(`${SESSION}/agent/q-1/abcdef012345-`)).toBe(true);
    expect(k.endsWith('.png')).toBe(true);
  });

  it('같은 파일을 다시 내면 같은 경로(덮어쓰기 = 최신 제출본)', () => {
    expect(submittedStorageKey(SESSION, 'q', 'summary.csv', hash('summary.csv')))
      .toBe(submittedStorageKey(SESSION, 'q', 'summary.csv', hash('summary.csv')));
  });
});

describe('제출 파일 표시 이름', () => {
  it('원래 경로(한글 그대로)를 작업 폴더 기준으로 보여 준다', () => {
    expect(relativeWorkPath(`${WORK_DIR}/검토결과.md`)).toBe('검토결과.md');
    expect(relativeWorkPath(`${WORK_DIR}/out/차트.png`)).toBe('out/차트.png');
    expect(artifactLabel(`${WORK_DIR}/검토결과.md`, `${SESSION}/agent/q/abc-_.md`)).toBe('검토결과.md');
  });
  it('원래 경로가 없으면 저장소 키의 마지막 부분', () => {
    expect(artifactLabel(null, `${SESSION}/agent/summary.csv`)).toBe('summary.csv');
  });
});
