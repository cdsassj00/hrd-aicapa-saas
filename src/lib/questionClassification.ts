import type { SupabaseClient } from '@supabase/supabase-js';
import { isCompetencyCode, parseSector, type CompetencyCode, type Sector } from './questionTaxonomy';

export { classificationMeta } from './questionTaxonomy';

type Difficulty = 'easy' | 'medium' | 'hard';

export interface EditorQuestion {
  id?: string;
  code?: string | null;
  type: string;
  content: string;
  difficulty: Difficulty;
  max_score: number;
  options?: unknown;
  correct_answer?: string | null;
  submission_slots?: unknown;
  allow_file_upload?: boolean;
  tags?: string[];
  attachments?: unknown[];
  competencyCodes: CompetencyCode[];
  sector: Sector;
}

const FRAMEWORK_CODE = 'ai-competency-6';

/** questions 원행(+ 역량 연결 코드) → 편집 화면 형태. 편집 화면을 원행으로 여는 곳에서 쓴다. */
export function editorQuestionFromRow(row: Record<string, any>) {
  const ak = (row.answer_key ?? {}) as Record<string, any>;
  const { question_competencies, ...rest } = row;
  const competencyCodes: CompetencyCode[] = ((question_competencies ?? []) as { weight?: number | null; competencies?: { code?: string } | null }[])
    .filter((qc) => isCompetencyCode(qc?.competencies?.code))
    .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))
    .map((qc) => qc.competencies!.code as CompetencyCode);
  return {
    ...rest,
    max_score: row.points ?? 0,
    tags: ak.tags ?? [],
    options: ak.options ?? null,
    correct_answer: ak.correct_answer ?? null,
    allow_file_upload: ak.allow_file_upload ?? false,
    submission_slots: ak.submission_slots ?? null,
    competencyCodes,
    sector: parseSector(ak.meta?.sector),
  };
}

export function validateClassification(q: { competencyCodes: unknown[]; sector: unknown }): string | null {
  if (!q.competencyCodes.some(isCompetencyCode)) return '주 역량을 고르세요';
  if (!parseSector(q.sector)) return '분야를 고르세요';
  return null;
}

/** 편집 화면 값 → questions 행. 옛 칸은 answer_key 안에 두고, 기존 키(category·grade·meta 등)는 지우지 않는다. */
export function buildQuestionWrite(q: EditorQuestion, existingAnswerKey: Record<string, unknown> | null) {
  const existing = existingAnswerKey ?? {};
  const existingMeta = existing.meta && typeof existing.meta === 'object' && !Array.isArray(existing.meta)
    ? (existing.meta as Record<string, unknown>)
    : {};
  const answer_key: Record<string, unknown> = {
    ...existing,
    options: q.type === 'multiple_choice' ? (q.options ?? null) : null,
    correct_answer: q.type === 'short_answer' ? (q.correct_answer ?? null) : null,
    submission_slots: q.submission_slots ?? null,
    allow_file_upload: q.allow_file_upload ?? false,
    tags: q.tags ?? [],
    meta: { ...existingMeta, sector: q.sector },
  };
  return {
    code: q.code ? q.code.trim() || null : null,
    type: q.type || 'essay',
    content: q.content,
    difficulty: (q.difficulty || 'medium') as Difficulty,
    points: q.max_score,
    attachments: q.attachments ?? [],
    answer_key,
  };
}

/** 문항의 6대 역량 연결을 codes 와 같게 맞춘다(첫 코드 가중치 1, 나머지 0.5). 던지지 않는다. */
export async function syncQuestionCompetencies(
  client: SupabaseClient,
  questionId: string,
  codes: CompetencyCode[],
): Promise<{ error: string | null }> {
  try {
    let ids: { id: string; code: string }[] = [];
    if (codes.length > 0) {
      const { data, error } = await client
        .from('competencies')
        .select('id, code, competency_frameworks!inner(code)')
        .eq('competency_frameworks.code', FRAMEWORK_CODE)
        .is('competency_frameworks.org_id', null)
        .in('code', codes);
      if (error) return { error: error.message };
      ids = (data ?? []) as { id: string; code: string }[];
    }
    const keep = ids.map((r) => r.id);
    let del = client.from('question_competencies').delete().eq('question_id', questionId);
    if (keep.length > 0) del = del.not('competency_id', 'in', `(${keep.join(',')})`);
    const { error: delErr } = await del;
    if (delErr) return { error: delErr.message };
    const rows = codes.flatMap((code, i) => {
      const hit = ids.find((r) => r.code === code);
      return hit ? [{ question_id: questionId, competency_id: hit.id, weight: i === 0 ? 1 : 0.5 }] : [];
    });
    if (rows.length > 0) {
      const { error } = await client.from('question_competencies').upsert(rows, { onConflict: 'question_id,competency_id' });
      if (error) return { error: error.message };
    }
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
