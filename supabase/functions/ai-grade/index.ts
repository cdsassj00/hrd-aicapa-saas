import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { AiPaymentRequiredError, AiRateLimitError, chatCompletion } from "../_shared/ai.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { QUESTION_SELECT, toLegacyQuestion } from "../_shared/questionShape.ts";
import {
  askWithImageFallback, type AgentEvent, type ArtifactEvidence, buildWorkGradingMessages, type GradingImage, isTextArtifact, parseWorkGrading,
  rubricSlots, summarizeArtifacts, summarizeEvents,
} from "../_shared/workGrading.ts";
import {
  isVisionImage, slotFileName, slotFilePaths, toDataUrl, VISION_MAX_BYTES, VISION_MAX_IMAGES,
} from "../_shared/artifactPreview.ts";
import { artifactLabel } from "../_shared/submittedFiles.ts";
import {
  checkTraps, parseTrapReview, pickFindingsText, readTrapKey, reviewDisagreements, type TrapCheck, trapFeedback, trapSlotScores,
} from "../_shared/judgmentTraps.ts";

/** 판단력 문항의 함정 대조 결과 — answer_trap_checks 에 저장(평가자만 읽음) */
type TrapPayload = { check: TrapCheck; total: number; disagreements: { ai_only: string[]; system_only: string[] } };

// [2026-12 배포] 실무형(작업형·파일 제출 세트 문항)인가 — 과정 기록·산출물로 채점한다(gradeWorkAnswer).
// 예전에는 '외부 AI 채점 → CSV 업로드'로만 점수가 들어갔다. 이제 플랫폼 안에서 바로 채점한다.
// 원본에서 "세트 문항"은 곧 작업형 시나리오 묶음이었으므로 set_id 로 판단했다.
// SaaS 문제은행은 세트를 문항 묶음(패키지)으로도 쓴다 — 객관식·단답 20문항짜리
// "AI 리터러시 스크리닝"도 세트다. set_id 기준이면 이런 시험은 총점이 영영 안
// 나온다(E2E: "AI 채점 완료 총점: null점"). 그래서 유형으로 판단한다.
function needsExternalGrading(q: any): boolean {
  return Boolean(q.set_id) && (q.type === "work_based" || q.type === "file_upload");
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function getClient() {
  return createClient(supabaseUrl, supabaseKey);
}

async function updateJob(
  jobId: string,
  patch: Record<string, unknown>,
) {
  try {
    await getClient().from("grading_jobs").update(patch).eq("id", jobId);
  } catch (e) {
    console.error(`[ai-grade] failed updating job ${jobId}`, e);
  }
}

const MAX_ARTIFACT_READ = 200_000; // 파일 하나에서 읽는 최대 바이트
const MAX_ARTIFACTS = 8;

/** 실무형 1문항: E2B 과정 기록 + 제출 파일 + 기준표 → AI 채점 */
async function gradeWorkAnswer(
  supabase: ReturnType<typeof getClient>,
  sessionId: string,
  question: any,
  answer: any,
): Promise<{ score: number; feedback: string; slot_scores: Record<string, number>; trap?: TrapPayload }> {
  const slots = rubricSlots(question.answer_key, question.max_score);
  const trapKey = readTrapKey(question.answer_key);

  const { data: agents } = await supabase
    .from("exam_agent_sessions").select("id").eq("session_id", sessionId).eq("question_id", question.id);
  const agentIds = (agents ?? []).map((a: any) => a.id);

  let events: AgentEvent[] = [];
  const arts: ArtifactEvidence[] = [];
  const images: GradingImage[] = [];

  // 제출 파일 하나를 채점 증거로: 텍스트는 본문, 래스터 이미지는 채점관에게 첨부(개수·크기 한도 안에서).
  const addEvidence = async (storagePath: string | null, label: string, bytes: number | null, source: "agent" | "slot") => {
    const item: ArtifactEvidence = { path: label, bytes, source };
    if (storagePath && isTextArtifact(label) && (bytes ?? 0) <= MAX_ARTIFACT_READ) {
      const { data: blob } = await supabase.storage.from("answer-files").download(storagePath);
      if (blob) item.text = await blob.text();
    } else if (storagePath && isVisionImage(label) && images.length < VISION_MAX_IMAGES) {
      const { data: blob } = await supabase.storage.from("answer-files").download(storagePath);
      if (blob && blob.size <= VISION_MAX_BYTES) {
        images.push({ path: label, dataUrl: toDataUrl(label, new Uint8Array(await blob.arrayBuffer())) });
        item.imageIndex = images.length;
        item.bytes = item.bytes ?? blob.size;
      }
    }
    arts.push(item);
  };

  if (agentIds.length) {
    const [{ data: ev }, { data: af }] = await Promise.all([
      supabase.from("exam_agent_events").select("seq, role, kind, content")
        .in("agent_id", agentIds).order("seq", { ascending: true }).limit(800),
      supabase.from("exam_agent_artifacts").select("sandbox_path, storage_path, bytes")
        .in("agent_id", agentIds).eq("submitted", true).limit(MAX_ARTIFACTS),
    ]);
    events = (ev ?? []) as AgentEvent[];
    for (const a of af ?? []) {
      await addEvidence(a.storage_path ?? null, artifactLabel(a.sandbox_path, a.storage_path), a.bytes ?? null, "agent");
    }
  }

  // E2B 밖에서 제출 슬롯으로 올린 파일도 읽는다(예전에는 경로 문자열만 채점관에게 갔다).
  for (const sp of slotFilePaths(answer?.slot_values, sessionId).slice(0, MAX_ARTIFACTS)) {
    await addEvidence(sp, slotFileName(sp), null, "slot");
  }

  const answerText = [answer?.content, answer?.slot_values ? JSON.stringify(answer.slot_values) : ""]
    .filter((s) => s && String(s).trim() && String(s) !== "{}").join("\n");

  // 판단력 문항: 함정 발견·오탐은 정답 대조로 정한다. 채점관 AI 는 나머지 항목만 본다.
  // 받은 자료 원문을 함께 넘겨, 자료를 그대로 옮겨 적은 줄은 지적으로 세지 않는다.
  let trapCheck: TrapCheck | null = null;
  if (trapKey) {
    const { data: fx } = await supabase.from("question_fixtures").select("content").eq("question_id", question.id);
    const materials = (fx ?? []).map((f: { content: string | null }) => String(f.content ?? ""));
    trapCheck = checkTraps(pickFindingsText(arts, answerText, trapKey.findingsFile), trapKey, materials);
  }
  const fixed = trapKey && trapCheck ? trapSlotScores(trapCheck, trapKey, slots) : {};
  const aiSlots = slots.filter((s) => !(s.id in fixed));
  const trapOf = (disagreements = { ai_only: [] as string[], system_only: [] as string[] }): TrapPayload | undefined =>
    trapKey && trapCheck ? { check: trapCheck, total: trapKey.traps.length, disagreements } : undefined;

  // 아무것도 안 했으면 AI 를 부르지 않는다(비용·오채점 방지)
  if (!events.length && !arts.length && !answerText) {
    const zero = Object.fromEntries(slots.map((s) => [s.id, 0]));
    return { score: 0, slot_scores: zero, feedback: "[AI 실무형 채점]\n작업 기록·제출 파일·답안이 모두 없어 0점입니다.", trap: trapOf() };
  }

  const ask = (withImages: boolean) => chatCompletion({
    messages: buildWorkGradingMessages({
      question: question.content ?? "",
      slots: aiSlots,
      answerKey: question.answer_key,
      answerText,
      eventsText: summarizeEvents(events),
      artifactsText: summarizeArtifacts(withImages ? arts : arts.map(({ imageIndex: _i, ...a }) => a)),
      images: withImages ? images : [],
      trap: trapKey && trapCheck ? { key: trapKey, check: trapCheck } : undefined,
    }),
    // 이미지가 있으면 비전 모델을 따로 지정할 수 있다(없으면 기본 모델 — gpt-4o 계열은 이미지를 받는다).
    model: withImages ? (Deno.env.get("AI_VISION_MODEL") || undefined) : undefined,
    jsonMode: true,
  });

  // 모델이 이미지를 받지 못하면 텍스트만으로 다시 채점하고, 그림은 사람이 보도록 피드백에 표시한다.
  // 결정론 항목만 있는 문항이면 AI 를 부르지 않는다.
  const { raw, note: imageNote } = aiSlots.length
    ? await askWithImageFallback(ask, images.length, (e) => e instanceof AiRateLimitError || e instanceof AiPaymentRequiredError)
    : { raw: "{}", note: "" };
  const r = parseWorkGrading(raw, aiSlots);

  let trapNote = "";
  let disagreements = { ai_only: [] as string[], system_only: [] as string[] };
  if (trapKey && trapCheck) {
    disagreements = reviewDisagreements(trapCheck, parseTrapReview(raw));
    const fixedLines = slots.filter((s) => s.id in fixed).map((s) => `[${s.label}] ${fixed[s.id]}/${s.max_score} — 시스템 대조`);
    const diff = disagreements.ai_only.length + disagreements.system_only.length;
    trapNote = `\n${trapFeedback(trapCheck, trapKey.traps.length)}\n${fixedLines.join("\n")}` +
      (diff ? `\n(채점관 AI 의 판단이 시스템 대조와 다른 함정 ${diff}개 — 채점자 확인 필요)` : "");
  }
  const slot_scores = { ...r.slot_scores, ...fixed };
  const rawScore = Object.values(slot_scores).reduce((a, b) => a + b, 0);

  // 기준표 배점 합과 문항 배점이 다르면 문항 배점으로 환산한다
  const slotMax = slots.reduce((a, s) => a + s.max_score, 0);
  const qMax = Number(question.max_score) || slotMax;
  const score = slotMax > 0 && slotMax !== qMax ? Math.round((rawScore / slotMax) * qMax * 10) / 10 : rawScore;
  const note = slotMax !== qMax ? `\n(기준표 ${rawScore}/${slotMax}점 → 문항 배점 환산 ${score}/${qMax}점)` : "";
  return { score, slot_scores, feedback: r.feedback + trapNote + note + imageNote, trap: trapOf(disagreements) };
}

async function performGrading(jobId: string, session_id: string) {
  const supabase = getClient();
  try {

    await updateJob(jobId, { status: "processing", progress: 5 });

    const { data: session } = await supabase
      .from("exam_sessions").select("*").eq("id", session_id).single();
    if (!session) throw new Error("Session not found");

    const { data: exam } = await supabase
      .from("exams").select("*").eq("id", session.exam_id).single();

    const { data: eqs } = await supabase
      .from("exam_questions")
      .select("question_id, order_num")
      .eq("exam_id", session.exam_id)
      .order("order_num");
    const qIds = (eqs || []).map((eq: any) => eq.question_id);

    const [{ data: answers }, { data: rawQuestions }] = await Promise.all([
      supabase.from("answers").select("*").eq("session_id", session_id),
      qIds.length > 0
        ? supabase.from("questions").select(QUESTION_SELECT).in("id", qIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    if (!answers || !rawQuestions) throw new Error("Failed to fetch data");
    // 문항은 조직 문제은행 구조(points·answer_key) → 채점 로직이 쓰는 형태로 펼친다.
    const questions = rawQuestions.map(toLegacyQuestion);

    // 실무형은 답안 칸을 비워 두고 E2B 작업·파일 제출만 했을 수 있다. 그래도 채점되도록 빈 답안 행을 만든다.
    const answered = new Set(answers.map((a: any) => a.question_id));
    for (const q of questions) {
      if (!needsExternalGrading(q) || answered.has(q.id)) continue;
      const { data: row } = await supabase.from("answers")
        .insert({ org_id: session.org_id, session_id, question_id: q.id, content: "" })
        .select("*").single();
      if (row) answers.push(row);
    }

    await updateJob(jobId, { progress: 15 });

    // 슬롯 헬퍼 (프론트 examStructure.ts 와 동일한 정규화)
    const parseSlots = (raw: any, qtype: string, maxScore: number): any[] => {
      if (Array.isArray(raw) && raw.length > 0) {
        return raw.filter((s: any) => s && typeof s === "object" && s.id).map((s: any, i: number) => ({
          id: String(s.id ?? `slot${i + 1}`),
          type: s.type ?? "text",
          label: s.label ?? `답안 ${i + 1}`,
          max_score: Number.isFinite(s.max_score) ? Number(s.max_score) : 0,
          correct_answer: s.correct_answer ?? null,
          auto_grade: s.auto_grade ?? "none",
          tolerance: s.tolerance ?? 0,
          rubric: s.rubric ?? null,
        }));
      }
      const baseType = qtype === "file_upload" || qtype === "work_based" ? "file"
        : qtype === "essay" ? "long_text" : "text";
      return [{ id: "default", type: baseType, label: "답안", max_score: maxScore, auto_grade: "none" }];
    };

    const getSlotValues = (answer: any, slots: any[]): Record<string, string> => {
      const out: Record<string, string> = {};
      const sv = answer?.slot_values;
      if (sv && typeof sv === "object" && !Array.isArray(sv)) {
        for (const slot of slots) out[slot.id] = sv[slot.id] == null ? "" : String(sv[slot.id]);
        return out;
      }
      if (slots.length === 1) {
        const s = slots[0];
        out[s.id] = s.type === "file" ? (answer?.file_url ?? "") : (answer?.content ?? "");
      }
      return out;
    };

    const autoGradeSlot = (slot: any, value: string): { score: number; matched: boolean } | null => {
      if (!slot.auto_grade || slot.auto_grade === "none") return null;
      const correct = slot.correct_answer;
      if (correct == null || correct === "") return null;
      const v = (value ?? "").toString().trim();
      if (slot.auto_grade === "exact") {
        const matched = v === String(correct).trim();
        return { score: matched ? slot.max_score : 0, matched };
      }
      if (slot.auto_grade === "numeric") {
        const num = parseFloat(v.replace(/,/g, ""));
        const target = parseFloat(String(correct));
        if (!isFinite(num) || !isFinite(target)) return { score: 0, matched: false };
        const tol = Number(slot.tolerance ?? 0);
        const matched = Math.abs(num - target) <= tol;
        return { score: matched ? slot.max_score : 0, matched };
      }
      return null;
    };

    type PerAnswerResult = {
      answer_id: string; score: number; feedback: string; slot_scores: Record<string, number>;
      question_id?: string; trap?: TrapPayload;
    };
    const results: PerAnswerResult[] = [];
    const total = answers.length || 1;

    for (let i = 0; i < answers.length; i++) {
      const answer = answers[i];
      const question = questions.find((q: any) => q.id === answer.question_id);
      if (!question) continue;

      // 실무형: E2B 과정 기록·제출 파일·기준표로 플랫폼 안에서 채점
      if (needsExternalGrading(question)) {
        try {
          const w = await gradeWorkAnswer(supabase, session_id, question, answer);
          results.push({ answer_id: answer.id, question_id: question.id, ...w });
        } catch (e) {
          const reason = e instanceof AiRateLimitError ? "요청 한도 초과"
            : e instanceof AiPaymentRequiredError ? "크레딧 부족"
            : e instanceof Error ? e.message : "알 수 없는 오류";
          console.error(`[ai-grade] work grading failed q=${question.id}`, e);
          results.push({ answer_id: answer.id, score: 0, slot_scores: {}, feedback: `[AI 실무형 채점 실패] ${reason} — 다시 채점하거나 직접 입력하세요.` });
        }
        const pct = 15 + Math.round(((i + 1) / total) * 75);
        await updateJob(jobId, { progress: pct });
        continue;
      }



      // 객관식
      if (question.type === "multiple_choice") {
        const opts = Array.isArray(question.options) ? question.options : [];
        const correctOpt = opts.find((o: any) => o.is_correct === true);
        const answerText = (answer.content || "").trim();
        const circledToIndex: Record<string, number> = { "①": 0, "②": 1, "③": 2, "④": 3, "⑤": 4 };
        const letterToIndex: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, E: 4, a: 0, b: 1, c: 2, d: 3, e: 4 };

        let isCorrect = false;
        let correctLabel = question.correct_answer || "";

        if (correctOpt) {
          const correctId = String(correctOpt.id ?? "").trim();
          if (correctId && correctId === answerText) isCorrect = true;
          if (!isCorrect && correctOpt.text?.trim() === answerText) isCorrect = true;
          const correctIndex = opts.indexOf(correctOpt);
          if (!isCorrect && correctIndex >= 0) {
            const answerIdx = circledToIndex[answerText] ?? letterToIndex[answerText] ?? (answerText.match(/^\d+$/) ? parseInt(answerText) : -1);
            if (answerIdx === correctIndex || answerText === String(correctIndex)) isCorrect = true;
          }
          correctLabel = correctOpt.text || correctLabel;
        } else if (question.correct_answer) {
          const ca = question.correct_answer.trim();
          const correctIdx = circledToIndex[ca] ?? letterToIndex[ca] ?? (ca.match(/^\d+$/) ? parseInt(ca) - 1 : -1);
          const answerIdx = circledToIndex[answerText] ?? letterToIndex[answerText] ?? (answerText.match(/^\d+$/) ? parseInt(answerText) : -1);
          if (correctIdx >= 0 && answerIdx >= 0) isCorrect = correctIdx === answerIdx;
          else isCorrect = answerText === ca;
          if (correctIdx >= 0 && opts[correctIdx]) correctLabel = opts[correctIdx].text || opts[correctIdx].label || ca;
        }

        const s = isCorrect ? question.max_score : 0;
        results.push({
          answer_id: answer.id,
          score: s,
          feedback: isCorrect ? "정답입니다." : `오답입니다. 정답: ${correctLabel}`,
          slot_scores: { default: s },
        });
        const pct = 15 + Math.round(((i + 1) / total) * 75);
        await updateJob(jobId, { progress: pct });
        continue;
      }

      // 서술/단답/작업/실기 → 슬롯별 채점
      const slots = parseSlots(question.submission_slots, question.type, question.max_score);
      const values = getSlotValues(answer, slots);
      const slot_scores: Record<string, number> = {};
      const perSlotFeedback: string[] = [];

      for (const slot of slots) {
        const val = values[slot.id] ?? "";
        const auto = autoGradeSlot(slot, val);
        if (auto) {
          slot_scores[slot.id] = auto.score;
          perSlotFeedback.push(`[${slot.label}] 자동채점: ${auto.matched ? "정답" : "오답"} (${auto.score}/${slot.max_score})`);
          continue;
        }
        if (slot.type === "file") {
          slot_scores[slot.id] = 0;
          const submitted = val ? "제출됨" : "미제출";
          perSlotFeedback.push(`[${slot.label}] 파일 ${submitted} — 수동 채점 필요 (0/${slot.max_score})`);
          continue;
        }
        if (!val || !String(val).trim()) {
          slot_scores[slot.id] = 0;
          perSlotFeedback.push(`[${slot.label}] 미입력 (0/${slot.max_score})`);
          continue;
        }
        const rubric = slot.rubric ? `\n[채점 기준]\n${slot.rubric}\n` : "";
        const correctHint = slot.correct_answer ? `\n[모범답안/참고]\n${slot.correct_answer}\n` : "";
        const prompt = `당신은 시험 채점관입니다. 아래 문항의 특정 슬롯 답안을 채점해주세요.

[문항]
${question.content}

[슬롯 정보]
- 라벨: ${slot.label}
- 배점: ${slot.max_score}점
${rubric}${correctHint}
[응시자 입력]
${val}

다음 형식으로 응답해주세요:
점수: [0~${slot.max_score} 사이 정수]
피드백: [간단한 채점 사유 1~2문장]`;

        try {
          const aiText = await chatCompletion({
            messages: [
              { role: "system", content: "시험 답안을 정확하고 공정하게 채점하는 전문 채점관입니다. 반드시 '점수: N' 형식으로 시작하세요." },
              { role: "user", content: prompt },
            ],
          });
          const scoreMatch = aiText.match(/점수:\s*(\d+)/);
          const feedbackMatch = aiText.match(/피드백:\s*([\s\S]*)/);
          const aiScore = scoreMatch ? Math.min(parseInt(scoreMatch[1]), slot.max_score) : 0;
          const aiFeedback = feedbackMatch ? feedbackMatch[1].trim() : aiText;
          slot_scores[slot.id] = aiScore;
          perSlotFeedback.push(`[${slot.label}] ${aiScore}/${slot.max_score} — ${aiFeedback}`);
        } catch (aiErr: unknown) {
          slot_scores[slot.id] = 0;
          const reason = aiErr instanceof AiRateLimitError ? "요청 한도 초과"
            : aiErr instanceof AiPaymentRequiredError ? "크레딧 부족"
            : aiErr instanceof Error ? aiErr.message : "알 수 없는 오류";
          perSlotFeedback.push(`[${slot.label}] AI 채점 실패: ${reason}`);
        }
      }

      const scoreSum = Object.values(slot_scores).reduce((a, b) => a + (Number(b) || 0), 0);
      results.push({
        answer_id: answer.id,
        score: scoreSum,
        feedback: `[AI 채점]\n${perSlotFeedback.join("\n")}`,
        slot_scores,
      });

      const pct = 15 + Math.round(((i + 1) / total) * 75);
      await updateJob(jobId, { progress: pct });
    }

    for (const r of results) {
      await supabase.from("answers").update({
        score: r.score,
        feedback: r.feedback,
        slot_scores: r.slot_scores as any,
      }).eq("id", r.answer_id);
      // 함정별 상세(어떤 함정을 찾고 놓쳤나)는 정답이 드러나므로 응시자가 읽는 answers 가 아니라
      // 평가자만 읽는 표에 둔다.
      if (r.trap && r.question_id) {
        const { error: tcErr } = await supabase.from("answer_trap_checks").upsert({
          org_id: session.org_id, session_id, question_id: r.question_id, answer_id: r.answer_id, payload: r.trap,
        }, { onConflict: "answer_id" });
        if (tcErr) console.error(`[ai-grade] trap check save failed answer=${r.answer_id}`, tcErr);
      }
    }

    // 실무형까지 모두 채점했으므로 총점·합격 여부를 확정한다.
    // (채점 CSV 업로드는 사람이 점수를 덮어쓸 때 쓰는 보조 수단으로 남는다)

    const maxPossible = questions.reduce((sum: number, q: any) => sum + (q.max_score || 0), 0);
    const rawTotal = results.reduce((sum, r) => sum + r.score, 0);
    const totalScore = maxPossible > 0 ? Math.round((rawTotal / maxPossible) * 100) : 0;
    const passScore = exam?.pass_score ?? 75;
    const finalStatus = totalScore >= passScore ? "passed" : "failed";

    console.log(`[ai-grade] session=${session_id} raw=${rawTotal}/${maxPossible} normalized=${totalScore}/100 pass=${passScore} status=${finalStatus}`);

    await supabase.from("exam_sessions").update({ score_total: totalScore, status: finalStatus }).eq("id", session_id);

    await updateJob(jobId, {
      status: "completed",
      progress: 100,
      result_total: totalScore,
      result_status: finalStatus,
    });
  } catch (e) {
    console.error(`[ai-grade] job ${jobId} failed:`, e);
    await updateJob(jobId, {
      status: "failed",
      error_message: e instanceof Error ? e.message : String(e),
    });
  }
}

async function processQueueSequentially(jobs: { id: string; session_id: string }[]) {
  for (const j of jobs) {
    try {
      await performGrading(j.id, j.session_id);
    } catch (e) {
      console.error(`[ai-grade] queue job ${j.id} crashed`, e);
    }
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const body = await req.json();
    const supabase = getClient();

    // 호출자 권한: 채점 대상 세션들이 속한 조직의 감독관(또는 플랫폼 운영자)만.
    // 이 함수는 service_role 로 점수를 쓰므로, 여기서 막지 않으면 누구나 채점을 돌릴 수 있다.
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "unauthorized" }, 401);
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: userData } = await userClient.auth.getUser();
    if (!userData?.user) return json({ error: "unauthorized" }, 401);
    const requested: string[] = Array.isArray(body?.session_ids) ? body.session_ids : body?.session_id ? [body.session_id] : [];
    if (requested.length === 0) throw new Error("session_id or session_ids is required");
    const { data: sessRows } = await supabase.from("exam_sessions").select("id, org_id").in("id", requested);
    const orgIds = [...new Set((sessRows || []).map((r: any) => r.org_id))];
    if ((sessRows || []).length !== requested.length) return json({ error: "세션을 찾을 수 없습니다." }, 404);
    const { data: isPlatformAdmin } = await userClient.rpc("is_platform_admin");
    if (!isPlatformAdmin) {
      for (const orgId of orgIds) {
        const { data: ok } = await userClient.rpc("is_org_examiner", { _org_id: orgId });
        if (!ok) return json({ error: "채점 권한이 없습니다." }, 403);
      }
    }

    // Bulk mode: { session_ids: [...] }
    if (Array.isArray(body?.session_ids) && body.session_ids.length > 0) {
      const rows = body.session_ids.map((sid: string) => ({ session_id: sid, status: "pending", progress: 0 }));
      const { data: jobs, error } = await supabase.from("grading_jobs").insert(rows).select();
      if (error || !jobs) throw new Error(error?.message || "Failed to create jobs");

      // @ts-ignore EdgeRuntime
      EdgeRuntime.waitUntil(processQueueSequentially(jobs.map((j: any) => ({ id: j.id, session_id: j.session_id }))));

      return new Response(
        JSON.stringify({ enqueued: jobs.length, job_ids: jobs.map((j: any) => j.id) }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 202 },
      );
    }

    // Single mode
    const { session_id } = body;
    if (!session_id) throw new Error("session_id or session_ids is required");

    const { data: job, error } = await supabase
      .from("grading_jobs")
      .insert({ session_id, status: "pending", progress: 0 })
      .select()
      .single();
    if (error || !job) throw new Error(error?.message || "Failed to create job");

    // @ts-ignore EdgeRuntime
    EdgeRuntime.waitUntil(performGrading(job.id, session_id));

    return new Response(
      JSON.stringify({ job_id: job.id, session_id, status: "pending" }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 202 },
    );
  } catch (e) {
    console.error("ai-grade enqueue error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
