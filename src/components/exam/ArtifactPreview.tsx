// 산출물 미리보기 — 응시 화면(E2B 작업 공간)과 채점 화면이 같이 쓴다.
// 이미지·HTML(차트)·텍스트(CSV·코드)·PDF 를 창 안에서 바로 띄운다.
//
// HTML 은 sandbox="allow-scripts" iframe 에 srcdoc 으로 넣는다. allow-same-origin 이 없으므로
// 응시자가 만든 스크립트는 고유(opaque) 출처에서 돌고, 이 사이트의 로그인 정보·저장소에 닿지 못한다.
import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Copy, Download } from 'lucide-react';
import { previewKind, mimeOf, type PreviewKind } from '../../../supabase/functions/_shared/artifactPreview';

export interface PreviewSource {
  name: string;
  /** 파일 바이트 */
  bytes: Uint8Array;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const TEXT_MAX_LINES = 400;

export function ArtifactPreviewBody({ source }: { source: PreviewSource }) {
  const kind: PreviewKind = previewKind(source.name);
  const url = useMemo(() => {
    if (kind !== 'image' && kind !== 'pdf') return null;
    return URL.createObjectURL(new Blob([source.bytes], { type: mimeOf(source.name) }));
  }, [kind, source]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const text = useMemo(
    () => (kind === 'html' || kind === 'text' ? new TextDecoder().decode(source.bytes) : ''),
    [kind, source],
  );

  if (kind === 'image' && url) {
    return <img src={url} alt={source.name} className="mx-auto max-h-[70vh] max-w-full rounded border bg-white object-contain" />;
  }
  if (kind === 'pdf' && url) {
    return <iframe title={source.name} src={url} className="h-[70vh] w-full rounded border" />;
  }
  if (kind === 'html') {
    return (
      <iframe
        title={source.name}
        srcDoc={text}
        sandbox="allow-scripts"
        className="h-[70vh] w-full rounded border bg-white"
      />
    );
  }
  if (kind === 'text') {
    const lines = text.split('\n');
    const shown = lines.slice(0, TEXT_MAX_LINES).join('\n');
    return (
      <div>
        <pre className="max-h-[70vh] overflow-auto rounded border bg-muted/40 p-3 text-[12px] leading-relaxed whitespace-pre">{shown}</pre>
        {lines.length > TEXT_MAX_LINES && (
          <p className="mt-1 text-xs text-muted-foreground">앞 {TEXT_MAX_LINES}줄만 표시 · 전체 {lines.length}줄</p>
        )}
      </div>
    );
  }
  return <p className="text-sm text-muted-foreground">이 형식은 미리보기를 지원하지 않습니다. 내려받아 확인해 주세요.</p>;
}

/** 글자로 된 파일(CSV·MD·코드·HTML)인지 — 내용 복사 버튼을 보여 줄지 정한다 */
function isTextLike(name: string): boolean {
  const k = previewKind(name);
  return k === 'text' || k === 'html';
}

export function downloadBytes(source: PreviewSource) {
  const url = URL.createObjectURL(new Blob([source.bytes], { type: mimeOf(source.name) }));
  const a = document.createElement('a');
  a.href = url;
  a.download = source.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ArtifactPreviewDialog({
  source, onClose, allowDownload = true,
}: { source: PreviewSource | null; onClose: () => void; allowDownload?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [source]);
  const copyText = async (s: PreviewSource) => {
    try {
      await navigator.clipboard.writeText(new TextDecoder().decode(s.bytes));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Dialog open={!!source} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{source?.name}</DialogTitle>
          <DialogDescription>{source ? `${source.bytes.byteLength.toLocaleString('ko-KR')} bytes` : ''}</DialogDescription>
        </DialogHeader>
        {source && <ArtifactPreviewBody source={source} />}
        {source && (allowDownload || isTextLike(source.name)) && (
          <div className="flex justify-end gap-2">
            {isTextLike(source.name) && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void copyText(source)}>
                <Copy className="h-3.5 w-3.5" />{copied ? '복사됨' : '내용 복사'}
              </Button>
            )}
            {allowDownload && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => downloadBytes(source)}>
                <Download className="h-3.5 w-3.5" />내려받기
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 미리보기 상태 훅 — 여는 쪽이 바이트를 가져오는 방법만 다르다. */
export function usePreview() {
  const [source, setSource] = useState<PreviewSource | null>(null);
  return { source, open: setSource, close: () => setSource(null) };
}
