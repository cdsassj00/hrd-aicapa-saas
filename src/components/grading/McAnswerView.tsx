import { Check, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { circledLabel, gradeMc, optionText } from '@/lib/mcAnswer';

/** 채점 화면의 객관식 답안 — 선택지 전체에 응시자 선택과 정답을 표시한다 */
export default function McAnswerView({ options, correctAnswer, content }: {
  options: unknown[]; correctAnswer: unknown; content: string | null | undefined;
}) {
  const { chosenIndex, correctIndex, isCorrect } = gradeMc(options, correctAnswer, content);
  const raw = (content ?? '').trim();
  return (
    <div className="bg-muted/40 rounded p-2 text-[12px] break-words" data-testid="mc-answer">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-[10px] text-muted-foreground">응시자 선택</span>
        {raw ? (
          <Badge variant={isCorrect ? 'default' : 'destructive'} className="text-[9px] gap-0.5">
            {isCorrect ? <Check className="h-2.5 w-2.5" /> : <X className="h-2.5 w-2.5" />}
            {isCorrect ? '정답' : '오답'}
          </Badge>
        ) : (
          <span className="text-muted-foreground italic">(미응답)</span>
        )}
      </div>
      {/* 선택지에서 찾지 못한 값은 원문을 그대로 보여 준다 */}
      {raw && chosenIndex < 0 && <p className="mb-1 text-muted-foreground">응시자 입력: {raw}</p>}
      <ul className="space-y-1">
        {options.map((opt, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className={`whitespace-pre-wrap ${i === chosenIndex ? 'font-bold' : ''}`}>
              {circledLabel(i)} {optionText(opt, i)}
            </span>
            {i === chosenIndex && <Badge variant="secondary" className="shrink-0 text-[9px]">선택</Badge>}
            {i === correctIndex && <Badge variant="outline" className="shrink-0 text-[9px] border-emerald-500 text-emerald-700">정답</Badge>}
          </li>
        ))}
      </ul>
    </div>
  );
}
