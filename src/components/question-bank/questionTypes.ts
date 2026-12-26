import { QuestionType, QuestionDifficulty } from '@/types';

export const questionTypeLabels: Record<QuestionType, string> = {
  multiple_choice: '객관식',
  short_answer: '단답형',
  essay: '서술형',
  file_upload: '실기형',
  work_based: '작업형',
};

// 분류는 글자로 읽는다. 색은 선택·경고·오류에만 쓰므로 딱지는 모두 같은 모양이다.
const plainChip = 'border-border bg-transparent text-foreground';

export const questionTypeColors: Record<QuestionType, string> = {
  multiple_choice: plainChip,
  short_answer: plainChip,
  essay: plainChip,
  file_upload: plainChip,
  work_based: plainChip,
};

export const categoryColors: Record<string, string> = {
  '생성형AI활용': plainChip,
  '데이터분석': plainChip,
  '서비스구현': plainChip,
};

export const difficultyLabels: Record<QuestionDifficulty, string> = {
  easy: '하',
  medium: '중',
  hard: '상',
};

export const difficultyColors: Record<QuestionDifficulty, string> = {
  easy: plainChip,
  medium: plainChip,
  hard: plainChip,
};
