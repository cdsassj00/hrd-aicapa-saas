// AI 작업 공간 채팅의 답변 렌더러 — 모델 답변은 마크다운(굵게·목록·표·코드)으로 온다.
//
// 보안: 모델 출력은 신뢰하지 않는다. HTML 은 그대로 넣지 않는다(rehype-raw 쓰지 않음),
// 링크는 새 탭 + noopener, 이미지는 그리지 않고 대체 글자만 보인다.
import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  h1: ({ children }) => <p className="mb-1.5 mt-3 text-[15px] font-bold first:mt-0">{children}</p>,
  h2: ({ children }) => <p className="mb-1.5 mt-3 text-[14.5px] font-bold first:mt-0">{children}</p>,
  h3: ({ children }) => <p className="mb-1 mt-2.5 text-[14px] font-semibold first:mt-0">{children}</p>,
  h4: ({ children }) => <p className="mb-1 mt-2 text-[13.5px] font-semibold first:mt-0">{children}</p>,
  p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 list-disc space-y-0.5 pl-5 first:mt-0 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-0.5 pl-5 first:mt-0 last:mb-0">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5 marker:text-muted-foreground">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2">{children}</a>
  ),
  img: ({ alt }) => <span className="text-muted-foreground">[이미지{alt ? `: ${alt}` : ''}]</span>,
  hr: () => <hr className="my-3 border-border" />,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-input pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ className, children }) => {
    const block = /language-/.test(className ?? '') || String(children).includes('\n');
    return block
      ? <code className={`${className ?? ''} block`}>{children}</code>
      : <code className="rounded border bg-background px-1 py-0.5 font-mono text-[12.5px]">{children}</code>;
  },
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-lg border bg-background px-3.5 py-3 font-mono text-[12.5px] leading-relaxed">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border bg-background">
      <table className="w-full border-collapse text-[12.5px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-muted">{children}</thead>,
  th: ({ children }) => <th className="whitespace-nowrap border-b px-2.5 py-1.5 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b px-2.5 py-1.5 align-top last:border-b-0">{children}</td>,
};

// 창 크기를 끄는 동안 대화 전체가 다시 그려지지 않게 글이 같으면 건너뛴다.
export default memo(function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 break-words text-[14px] leading-relaxed">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
    </div>
  );
});
