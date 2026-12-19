// report-insights — 응시자 리포트 심화 분석(사고 과정 프로필 + 면접 질문 가이드) 만들기.
//
// HTTP 껍데기만 둔다. 지시문·해석·프로필 계산은 _shared/reportInsights.ts(순수 모듈, 테스트 있음).
//   POST { session_id, refresh?: boolean }
//   → 저장본이 있으면 그대로, 없거나 refresh 면 새로 만들어 저장하고 돌려준다.
// 권한: 그 세션 조직의 채점 권한자(소유자·관리자·감독관) 또는 플랫폼 운영자.
// 저장: report_insights(0051) — 사용자 직접 쓰기 불가, 이 함수(service_role)만 쓴다.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AiPaymentRequiredError, AiRateLimitError, chatCompletion } from "../_shared/ai.ts";
import { QUESTION_SELECT, toLegacyQuestion } from "../_shared/questionShape.ts";
import { type AgentEvent, isTextArtifact, summarizeEvents } from "../_shared/workGrading.ts";
import { slotFileName, slotFilePaths } from "../_shared/artifactPreview.ts";
import { artifactLabel } from "../_shared/submittedFiles.ts";
import {
  buildInsightMessages, type DeliverableFile, type InsightItem, parseInsights, userTurns,
} from "../_shared/reportInsights.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

const SUBMITTED = new Set(["submitted", "passed", "failed"]);
const MAX_FILE_BYTES = 200_000; // 결과물 파일 하나에서 읽는 최대 크기
const MAX_FILES = 6;
// deno-lint-ignore no-explicit-any
type Row = any;

/** 문항 본문 첫 줄을 제목으로(리포트 화면과 같은 규칙) */
function titleOf(content: string | null | undefined, fallback: string) {
  const line = (content ?? "").split("\n").map((s) => s.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean);
  if (!line) return fallback;
  return line.length > 60 ? line.slice(0, 60) + "…" : line;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST 만 받습니다." }, 405);

  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "로그인이 필요합니다." }, 401);
    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "로그인이 필요합니다." }, 401);

    const body = await req.json().catch(() => ({}));
    const sessionId = String(body?.session_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return json({ error: "session_id 가 필요합니다." }, 400);

    const db = createClient(URL_, SERVICE);
    const { data: session } = await db.from("exam_sessions").select("id, org_id, exam_id, status").eq("id", sessionId).maybeSingle();
    if (!session) return json({ error: "세션을 찾을 수 없습니다." }, 404);

    const { data: isPa } = await userClient.rpc("is_platform_admin");
    if (!isPa) {
      const { data: ok } = await userClient.rpc("is_org_examiner", { _org_id: session.org_id });
      if (!ok) return json({ error: "이 응시 결과를 볼 권한이 없습니다." }, 403);
    }

    if (!body?.refresh) {
      const { data: saved } = await db.from("report_insights").select("payload, created_at").eq("session_id", sessionId).maybeSingle();
      if (saved) return json({ insights: saved.payload, created_at: saved.created_at, cached: true });
    }
    if (!SUBMITTED.has(session.status)) return json({ error: "제출이 끝난 응시만 분석할 수 있습니다." }, 409);

    // ── 근거 모으기: 문항·답안·역량 매핑·심어 둔 함정·과정 기록 ──
    const [{ data: exam }, { data: eqs }, { data: answers }, { data: agents }] = await Promise.all([
      db.from("exams").select("title").eq("id", session.exam_id).maybeSingle(),
      db.from("exam_questions").select("question_id, order_num, points_override").eq("exam_id", session.exam_id).order("order_num"),
      db.from("answers").select("question_id, score, feedback, content, slot_values").eq("session_id", sessionId),
      db.from("exam_agent_sessions").select("id").eq("session_id", sessionId),
    ]);
    const qIds = (eqs ?? []).map((e: Row) => e.question_id);
    const [{ data: rawQs }, { data: links }] = await Promise.all([
      qIds.length ? db.from("questions").select(QUESTION_SELECT).in("id", qIds) : Promise.resolve({ data: [] as Row[] }),
      qIds.length ? db.from("question_competencies").select("question_id, competency_id").in("question_id", qIds) : Promise.resolve({ data: [] as Row[] }),
    ]);
    const compIds = [...new Set((links ?? []).map((l: Row) => l.competency_id))];
    const { data: comps } = compIds.length
      ? await db.from("competencies").select("id, name").in("id", compIds)
      : { data: [] as Row[] };
    const compName = new Map((comps ?? []).map((c: Row) => [c.id, c.name]));
    const qById = new Map((rawQs ?? []).map((r: Row) => toLegacyQuestion(r)).map((q: Row) => [q.id, q]));
    const ansByQ = new Map((answers ?? []).map((a: Row) => [a.question_id, a]));

    const items: InsightItem[] = (eqs ?? []).map((e: Row, i: number) => {
      const q = qById.get(e.question_id) ?? {};
      const a = ansByQ.get(e.question_id);
      const planted = (q.answer_key ?? {}).planted_errors;
      return {
        order: e.order_num ?? i + 1,
        title: titleOf(q.content, `문항 ${i + 1}`),
        type: q.type ?? "-",
        score: a?.score != null ? Number(a.score) : null,
        points: Number(e.points_override ?? q.max_score ?? 0),
        competencies: (links ?? []).filter((l: Row) => l.question_id === e.question_id).map((l: Row) => compName.get(l.competency_id)).filter(Boolean),
        feedback: a?.feedback ?? null,
        answerText: [a?.content, a?.slot_values && Object.keys(a.slot_values).length ? JSON.stringify(a.slot_values) : ""]
          .filter((x) => x && String(x).trim()).join("\n") || null,
        traps: planted ? JSON.stringify(planted) : null,
      };
    });

    // 결과물: AI 작업 공간에서 제출한 파일 + 제출 칸에 올린 파일(텍스트 계열만 본문을 읽는다)
    let events: AgentEvent[] = [];
    const deliverables: DeliverableFile[] = [];
    const readText = async (storagePath: string | null, name: string) => {
      if (!storagePath || deliverables.length >= MAX_FILES || !isTextArtifact(name)) return;
      const { data: blob } = await db.storage.from("answer-files").download(storagePath);
      if (blob && blob.size <= MAX_FILE_BYTES) deliverables.push({ name, text: await blob.text() });
    };
    const agentIds = (agents ?? []).map((a: Row) => a.id);
    if (agentIds.length) {
      const [{ data: ev }, { data: af }] = await Promise.all([
        db.from("exam_agent_events").select("seq, role, kind, content")
          .in("agent_id", agentIds).order("seq", { ascending: true }).limit(800),
        db.from("exam_agent_artifacts").select("sandbox_path, storage_path")
          .in("agent_id", agentIds).eq("submitted", true).limit(MAX_FILES),
      ]);
      events = (ev ?? []) as AgentEvent[];
      for (const f of af ?? []) {
        await readText(f.storage_path ?? null, artifactLabel(f.sandbox_path, f.storage_path));
      }
    }
    for (const a of answers ?? []) {
      for (const sp of slotFilePaths(a.slot_values, sessionId)) await readText(sp, slotFileName(sp));
    }
    const turns = userTurns(events);

    let insights;
    try {
      const raw = await chatCompletion({
        messages: buildInsightMessages({ examTitle: exam?.title ?? "", items, deliverables, turns, transcript: summarizeEvents(events, 20_000) }),
        jsonMode: true,
      });
      insights = parseInsights(raw, turns.length);
    } catch (e) {
      if (e instanceof AiRateLimitError) return json({ error: "AI 요청이 몰려 있습니다. 잠시 후 다시 시도해 주세요." }, 429);
      if (e instanceof AiPaymentRequiredError) return json({ error: "AI 사용 한도를 넘었습니다. 운영자에게 문의해 주세요." }, 402);
      throw e;
    }

    const { error: saveErr } = await db.from("report_insights").upsert({
      org_id: session.org_id, session_id: sessionId, payload: insights,
      model: Deno.env.get("AI_MODEL") ?? null, created_by: u.user.id, created_at: new Date().toISOString(),
    }, { onConflict: "session_id" });
    if (saveErr) console.error("[report-insights] save failed", saveErr);

    return json({ insights, created_at: new Date().toISOString(), cached: false });
  } catch (e) {
    console.error("[report-insights] error", e);
    return json({ error: e instanceof Error ? e.message : "분석 중 오류가 발생했습니다." }, 500);
  }
});
