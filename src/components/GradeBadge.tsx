import { ExamGrade } from '@/types';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const gradeLabel: Record<ExamGrade, string> = { green: '그린', blue: '블루', black: '블랙', '전문인재': '전문인재' };

// 등급은 선택 항목이다(exams.grade·certifications.grade 모두 NULL 허용, 조직 등급 체계는 grade_scales).
// 비었거나 목록에 없는 값이면 빈 표시만 한다 — 예전엔 여기서 터져 회차 목록 전체가 백지가 됐다.
export function GradeBadge({ grade, className }: { grade: ExamGrade | string | null | undefined; className?: string }) {
  if (!grade) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge variant="outline" className={cn('font-medium whitespace-nowrap', className)}>
      {gradeLabel[grade as ExamGrade] ?? grade}
    </Badge>
  );
}
