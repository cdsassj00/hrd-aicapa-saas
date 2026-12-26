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
  const competencyCodes = competencyCodesFromLinks(question_competencies);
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
    // 편집 화면이 단답형 외에는 정답 칸을 보여주지 않으므로, 그 경우 기존 값(세트 덮어쓰기 JSON의 객관식 정답·모범답안 등)을 보존한다.
    correct_answer: q.type === 'short_answer' ? (q.correct_answer ?? null) : (existing.correct_answer ?? null),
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

/** 역량 연결 행 → 유효한 코드만, 가중치 높은 순. */
export function competencyCodesFromLinks(
  links: { weight?: number | null; competencies?: { code?: string } | null }[] | null | undefined,
): CompetencyCode[] {
  return (links ?? [])
    .filter((qc) => isCompetencyCode(qc?.competencies?.code))
    .sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))
    .map((qc) => qc.competencies!.code as CompetencyCode);
}

/**
 * 저장이 끝난 문항들의 역량 연결을 한꺼번에 맞춘다(ids[i] ↔ codesList[i]). 던지지 않는다.
 * 빈·null 항목은 건드리지 않는다. 길이가 다르면 아무것도 쓰지 않고 경고만 돌려준다.
 * 실패는 모아서 경고 문자열 하나로 돌려준다(저장된 문항은 그대로).
 */
export async function syncCompetenciesForRows(
  client: SupabaseClient,
  ids: string[],
  codesList: (CompetencyCode[] | null | undefined)[],
): Promise<string | null> {
  if (ids.length !== codesList.length) {
    return `역량 연결을 건너뜀 — 저장된 문항 수(${ids.length})와 역량 목록 수(${codesList.length})가 다릅니다. 문항 편집에서 역량을 지정하세요.`;
  }
  const errors: string[] = [];
  for (let i = 0; i < ids.length; i++) {
    const codes = codesList[i];
    if (!codes || codes.length === 0) continue;
    const { error } = await syncQuestionCompetencies(client, ids[i], codes);
    if (error) errors.push(error);
  }
  return errors.length > 0
    ? `역량 연결 ${errors.length}건 실패 — 문항은 저장되었습니다. 문항 편집에서 역량을 다시 지정하세요. (${errors[0]})`
    : null;
}

/**
 * 문항의 6대 역량 연결을 codes 와 같게 맞춘다(첫 코드 가중치 1, 나머지 0.5). 던지지 않는다.
 * 순서: 조회 → upsert → 나머지 삭제. upsert 가 실패하면 아무것도 바뀌지 않고, 삭제가 실패하면 연결이 남을 뿐 빠지지 않는다.
 */
export async function syncQuestionCompetencies(
  client: SupabaseClient,
  questionId: string,
  codesInput: CompetencyCode[],
): Promise<{ error: string | null }> {
  try {
    const codes = [...new Set(codesInput)];
    if (codes.length === 0) {
      const { error } = await client.from('question_competencies').delete().eq('question_id', questionId);
      return { error: error ? error.message : null };
    }
    const { data, error } = await client
      .from('competencies')
      .select('id, code, competency_frameworks!inner(code, org_id)')
      .eq('competency_frameworks.code', FRAMEWORK_CODE)
      .is('competency_frameworks.org_id', null)
      .in('code', codes);
    if (error) return { error: error.message };
    const ids = (data ?? []) as { id: string; code: string }[];
    if (codes.some((c) => !ids.some((r) => r.code === c))) {
      return { error: '6대 역량 코드를 찾을 수 없습니다' };
    }
    const rows = codes.map((code, i) => ({
      question_id: questionId,
      competency_id: ids.find((r) => r.code === code)!.id,
      weight: i === 0 ? 1 : 0.5,
    }));
    const { error: upErr } = await client
      .from('question_competencies')
      .upsert(rows, { onConflict: 'question_id,competency_id' });
    if (upErr) return { error: upErr.message };
    const keep = rows.map((r) => r.competency_id);
    const { error: delErr } = await client
      .from('question_competencies')
      .delete()
      .eq('question_id', questionId)
      .not('competency_id', 'in', `(${keep.join(',')})`);
    return { error: delErr ? delErr.message : null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
