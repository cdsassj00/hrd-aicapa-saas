import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ChatMarkdown from '@/components/exam/ChatMarkdown';

const sample = `정제 방향은 이렇게 잡으면 됩니다.

**정제 규칙**
- \`amount\`: "₩", "," 제거 후 정수형 변환
- \`status\` 결측: 집계 대상에서 제외

| order_id | category | amount |
|---|---|---|
| O-0001 | 생활가전 | 289000 |

<script>alert(1)</script>`;

describe('채팅 답변 마크다운', () => {
  it('굵게·목록·코드·표를 그리고 HTML 은 넣지 않는다', () => {
    const { container } = render(<ChatMarkdown text={sample} />);
    expect(screen.getByText('정제 규칙').tagName).toBe('STRONG');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('code')?.textContent).toBe('amount');
    expect(container.querySelector('table')).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: 'category' })).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).not.toContain('**');
  });
});
