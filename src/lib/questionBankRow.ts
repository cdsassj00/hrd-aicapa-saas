import { competencyCodesFromLinks } from '@/lib/questionClassification';
import { deriveMetaTags, mergeTags } from '@/lib/questionTags';
import { parseSector } from '@/lib/questionTaxonomy';

// 새 스키마(questions: points + answer_key jsonb) → 화면이 기대하는 옛 필드 형태로 정규화.
// category/grade/tags/options/correct_answer/allow_file_upload 는 answer_key 안, 배점은 points.
// question_competencies(원본 연결)는 축 도출(toCompositionItem)에 필요하므로 그대로 둔다.
export function normalizeQuestion(q: any) {
  const ak = (q && q.answer_key) || {};
  const links = q?.question_competencies;
  const competencyCodes = competencyCodesFromLinks(links);
  const competencyNames: string[] = ((links || []) as { competencies?: { name?: string } | null }[])
    .map(qc => qc?.competencies?.name ?? '')
    .filter(Boolean);
  const tags: string[] = q.tags ?? ak.tags ?? [];
  return {
    ...q,
    competencyCodes,
    sector: parseSector(ak.meta?.sector),
    category: q.category ?? ak.category ?? null,
    grade: q.grade ?? ak.grade ?? null,
    tags,
    // 목록 표시·검색·필터용. 직접 태그 + 메타(섹터·도구·역량) 자동 태그. 저장하지 않는다.
    viewTags: mergeTags(tags, deriveMetaTags(ak, competencyNames, competencyCodes)),
    max_score: q.max_score ?? q.points ?? 0,
    allow_file_upload: q.allow_file_upload ?? ak.allow_file_upload ?? false,
    options: q.options ?? ak.options ?? null,
    correct_answer: q.correct_answer ?? ak.correct_answer ?? null,
    submission_slots: ak.submission_slots ?? null,
  };
}
