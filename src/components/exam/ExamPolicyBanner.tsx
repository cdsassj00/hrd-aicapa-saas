import { Badge } from '@/components/ui/badge';
import { Lock, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { mergeCustomTexts, ExamCustomTexts } from '@/lib/defaultCustomTexts';

const ALLOWED_TOOLS = [
  { name: 'ChatGPT' },
  { name: 'Claude' },
  { name: 'Google Gemini' },
  { name: 'Microsoft Copilot' },
  { name: 'Google 검색' },
];

const questionTypeLabels: Record<string, string> = {
  multiple_choice: '객관식',
  short_answer: '단답형',
  essay: '서술형',
  work_based: '작업형',
  file_upload: '실기형',
};

interface ExamPolicyBannerProps {
  questionType: string;
  customTexts?: ExamCustomTexts | null;
  /** 플랫폼 안 AI 작업 공간(tool_req = code_sandbox)에서 푸는 문항. 외부 AI 링크를 보이지 않는다. */
  inWorkspace?: boolean;
}

const policyOf = (type: string): 'restricted' | 'work' | 'file' =>
  type === 'work_based' ? 'work' : type === 'file_upload' ? 'file' : 'restricted';

/** 문항 머리에 붙는 한 줄 표시 — 이 문항에서 AI를 써도 되는지 */
export function ExamPolicyLabel({ questionType, className }: { questionType: string; className?: string }) {
  const restricted = policyOf(questionType) === 'restricted';
  const Icon = restricted ? Lock : ShieldCheck;
  return (
    <span className={cn('inline-flex items-center gap-2 text-[13px]', restricted ? 'font-medium text-destructive' : 'text-muted-foreground', className)}>
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.7} />
      {restricted ? 'AI 사용 금지' : 'AI 활용 가능'}
    </span>
  );
}

export default function ExamPolicyBanner({ questionType, customTexts, inWorkspace = false }: ExamPolicyBannerProps) {
  const ct = mergeCustomTexts(customTexts);
  const policy = policyOf(questionType);
  const restricted = policy === 'restricted';
  const title = restricted ? ct.policy_banner.restricted_title : policy === 'work' ? ct.policy_banner.allowed_title : '참고자료 활용 가능';
  const lines = restricted
    ? ct.policy_banner.restricted_lines
    : policy === 'work'
      ? ct.policy_banner.allowed_lines
      : ['파일 제출형 문항입니다. 필요한 도구를 활용할 수 있으나, 모든 활동이 기록됩니다.'];
  const Icon = restricted ? Lock : ShieldCheck;

  return (
    <div className={cn('flex items-start gap-3 rounded-[9px] border px-4 py-3.5', restricted ? 'border-destructive/30 bg-destructive/5' : 'bg-muted')}>
      <Icon className={cn('mt-0.5 h-[18px] w-[18px] shrink-0', restricted ? 'text-destructive' : 'text-foreground')} strokeWidth={1.7} />
      <div className="min-w-0">
        <p className={cn('text-[14px] font-semibold', restricted && 'text-destructive')}>{title}</p>
        <div className="mt-0.5 space-y-0.5 text-[13px] text-muted-foreground">
          {lines.map((line, i) => <p key={i}>{line}</p>)}
        </div>
        {policy === 'work' && (inWorkspace ? (
          // 작업 공간 문항은 그 창의 대화·실행 기록으로 채점한다 — 외부 AI 를 안내하면 작업 공간 경고와 어긋난다
          <p className="mt-1.5 text-[13px] font-medium">
            AI 작업 공간의 AI를 사용하세요. 대화·실행 과정이 기록되어 채점에 반영됩니다.
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ALLOWED_TOOLS.map((tool) => (
              <Badge key={tool.name} variant="outline" className="cursor-default bg-background font-normal">{tool.name}</Badge>
            ))}
            <Badge variant="outline" className="cursor-default bg-background font-normal">외 프로그램</Badge>
          </div>
        ))}
      </div>
    </div>
  );
}

export { questionTypeLabels };
