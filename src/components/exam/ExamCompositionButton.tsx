import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { supabase } from '@/integrations/supabase/client';
import { QUESTION_SELECT_CLASSIFIED } from '@/lib/questionShape';
import { toCompositionItem, summarizeComposition } from '@/lib/questionComposition';
import type { CompositionSummary } from '@/lib/questionComposition';
import CompositionSummaryPanel from '@/components/exam/CompositionSummaryPanel';
import { BarChart3 } from 'lucide-react';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; summary: CompositionSummary };

export default function ExamCompositionButton({ examId }: { examId: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  const load = async () => {
    setState({ kind: 'loading' });
    try {
      const { data: links, error: e1 } = await supabase
        .from('exam_questions')
        .select('question_id, order_num')
        .eq('exam_id', examId);
      if (e1) throw e1;
      const ids = Array.from(new Set(((links ?? []) as any[]).map((l) => l.question_id as string)));
      if (ids.length === 0) {
        setState({ kind: 'ready', summary: summarizeComposition([]) });
        return;
      }
      const { data: rows, error: e2 } = await supabase
        .from('questions')
        .select(QUESTION_SELECT_CLASSIFIED)
        .in('id', ids);
      if (e2) throw e2;
      setState({ kind: 'ready', summary: summarizeComposition(((rows ?? []) as any[]).map(toCompositionItem)) });
    } catch {
      setState({ kind: 'error' });
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) void load();
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="text-[11px] gap-1 h-7 text-muted-foreground">
          <BarChart3 className="h-3.5 w-3.5" />
          구성
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2" align="start">
        {state.kind === 'loading' && <div className="p-2 text-[12px] text-muted-foreground">불러오는 중…</div>}
        {state.kind === 'error' && <div className="p-2 text-[12px] text-destructive">구성을 불러오지 못했습니다</div>}
        {state.kind === 'ready' && <CompositionSummaryPanel summary={state.summary} className="border-0 bg-transparent p-1" />}
      </PopoverContent>
    </Popover>
  );
}
