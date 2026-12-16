// 채점 화면 — 응시자가 E2B 작업 공간에서 제출한 산출물을 채점자가 직접 열어 본다.
// AI 채점 결과를 검토할 때 "차트가 정말 맞게 그려졌나"를 사람이 확인하는 자리다.
import { useQuery } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Eye, Download, Paperclip, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { ArtifactPreviewDialog, downloadBytes, usePreview } from '@/components/exam/ArtifactPreview';
import { previewKind } from '../../../supabase/functions/_shared/artifactPreview';

// exam_agent_* 는 생성 타입에 없다.
const db = supabase as unknown as SupabaseClient;

type Row = { id: string; sandbox_path: string; storage_path: string | null; bytes: number | null };

export default function SubmittedArtifacts({ sessionId, questionId }: { sessionId: string; questionId: string }) {
  const { toast } = useToast();
  const preview = usePreview();
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['submitted-artifacts', sessionId, questionId],
    queryFn: async () => {
      const { data, error } = await db
        .from('exam_agent_artifacts')
        .select('id, sandbox_path, storage_path, bytes, exam_agent_sessions!inner(session_id, question_id)')
        .eq('exam_agent_sessions.session_id', sessionId)
        .eq('exam_agent_sessions.question_id', questionId)
        .eq('submitted', true);
      if (error) throw error;
      return (data ?? []) as unknown as Row[];
    },
  });

  const fetchBytes = async (r: Row) => {
    if (!r.storage_path) throw new Error('저장된 파일이 없습니다.');
    const { data, error } = await supabase.storage.from('answer-files').download(r.storage_path);
    if (error || !data) throw new Error(error?.message || '파일을 내려받지 못했습니다.');
    return new Uint8Array(await data.arrayBuffer());
  };

  const act = async (r: Row, mode: 'view' | 'download') => {
    setLoadingId(r.id + mode);
    try {
      const name = r.sandbox_path.split('/').pop() || r.sandbox_path;
      const src = { name, bytes: await fetchBytes(r) };
      if (mode === 'view') preview.open(src); else downloadBytes(src);
    } catch (e) {
      toast({ title: '산출물 열기 실패', description: e instanceof Error ? e.message : '', variant: 'destructive' });
    } finally {
      setLoadingId(null);
    }
  };

  if (isLoading) return <p className="text-[11px] text-muted-foreground">제출 산출물 불러오는 중…</p>;
  if (!rows.length) return <p className="text-[11px] text-muted-foreground">AI 작업 공간에서 제출한 산출물이 없습니다.</p>;

  return (
    <div className="space-y-1 rounded border bg-muted/30 p-2">
      <ArtifactPreviewDialog source={preview.source} onClose={preview.close} />
      <div className="flex items-center gap-1 text-[12px] font-medium"><Paperclip className="h-3.5 w-3.5" />제출 산출물 {rows.length}개</div>
      {rows.map((r) => {
        const name = r.sandbox_path.split('/').pop() || r.sandbox_path;
        return (
          <div key={r.id} className="flex items-center gap-2 text-[12px]">
            <span className="min-w-0 flex-1 truncate" title={r.sandbox_path}>{name}</span>
            {r.bytes != null && <span className="shrink-0 text-muted-foreground">{r.bytes.toLocaleString('ko-KR')}B</span>}
            {previewKind(name) !== 'none' && (
              <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]" disabled={!!loadingId} onClick={() => void act(r, 'view')}>
                {loadingId === r.id + 'view' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}보기
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-[11px]" disabled={!!loadingId} onClick={() => void act(r, 'download')}>
              {loadingId === r.id + 'download' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}내려받기
            </Button>
          </div>
        );
      })}
    </div>
  );
}
