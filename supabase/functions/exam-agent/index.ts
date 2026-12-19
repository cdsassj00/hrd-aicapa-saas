// 시험 에이전트 HTTP 껍데기.
//
// 로직은 _shared/examAgent.ts(순수) · _shared/sandbox.ts(공급자 래퍼)에 있다.
// 이 파일이 하는 일은 네 가지뿐이다.
//   (1) JWT 로 호출자 신원 확인 — 본문의 user id 를 믿지 않는다
//   (2) 그 사람이 정말 그 시험 세션의 응시자이고 세션이 진행 중인지 확인
//   (3) 과정 로그를 service_role 로 추가 (응시자는 쓰기 권한이 없다)
//   (4) 샌드박스 수명·턴 상한 등 비용 방어
//
// action
//   start     문항별 작업 공간 확보(없으면 샌드박스 생성) → agent_id 반환
//   chat      응시자 발언 1건 처리(도구 실행 포함)
//   files     샌드박스 현재 파일 목록
//   submit    지정 파일을 answer-files 버킷으로 복사하고 답안에 연결
//   close     샌드박스 종료
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.99.1";
import {
  historyFromEvents,
  runTurn,
  searchEnabled,
  type AgentContext,
  type EventKind,
  type EventRole,
} from "../_shared/examAgent.ts";
import { hasFixture, writeFixtures } from "../_shared/fixtures.ts";
import {
  isUnmodifiedTaskFile, markTaskFiles, readTaskFiles, type TaskFile,
} from "../_shared/taskFiles.ts";
import { bytesToBase64, mimeOf, previewAllowed } from "../_shared/artifactPreview.ts";
import { relativeWorkPath, submittedStorageKey } from "../_shared/submittedFiles.ts";
import {
  canDisposeSandbox, mergeTaskFiles, sharedSandboxCandidates, workspaceGroupOf, type WorkspaceRow,
} from "../_shared/workspaceShare.ts";

const DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024;
import { listTools, type McpServerConfig, type McpTool } from "../_shared/mcp.ts";
import {
  connectSandbox,
  createSandbox,
  resolveWorkPath,
  SandboxPathError,
  WORK_DIR,
  type ExamSandbox,
} from "../_shared/sandbox.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

/** 응시자 1인이 한 문항에서 쓸 수 있는 대화 턴 상한. 비용 방어 */
const MAX_TURNS_PER_QUESTION = 60;
/** 제출 가능한 파일 크기 상한 */
const MAX_SUBMIT_BYTES = 20 * 1024 * 1024;
/** 응시자가 올릴 수 있는 파일 크기 상한. base64 로 실려 오므로 더 낮게 잡는다 */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** 과정 로그 기록기. seq 를 서버가 매겨 순서를 보장한다 */
function makeRecorder(service: SupabaseClient, agentId: string, startSeq: number) {
  let seq = startSeq;
  return {
    async record(role: EventRole, kind: EventKind, content: Record<string, unknown>) {
      seq += 1;
      const { error } = await service
        .from("exam_agent_events")
        .insert({ agent_id: agentId, seq, role, kind, content });
      if (error) console.error("[exam-agent] event insert failed", error);
    },
    get seq() {
      return seq;
    },
  };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 작업 공간이 열린 환경을 기록한다. 실패해도 시험은 계속되어야 한다 */
async function snapshotEnv(
  service: SupabaseClient,
  agentId: string,
  env: Record<string, unknown>,
): Promise<void> {
  const { error } = await service
    .from("exam_agent_sessions")
    .update({ env_snapshot: env })
    .eq("id", agentId);
  if (error) console.error("[exam-agent] env snapshot failed", error);
}

/**
 * 회차에 연결할 MCP 서버를 모은다.
 *
 * exams.agent_env.mcp 에 이름이 적혀 있으면 그것만, 없으면 조직의 활성 서버
 * 전부. 한 서버가 죽어도 시험을 막지 않는다 — 건너뛰고 로그만 남긴다.
 * (회차 도중 외부 서버 장애로 응시가 중단되는 것이 더 나쁘다.)
 */
async function loadMcp(
  service: SupabaseClient,
  orgId: string,
  allow: string[] | null,
): Promise<{ tools: McpTool[]; servers: Map<string, McpServerConfig>; failed: string[] }> {
  const servers = new Map<string, McpServerConfig>();
  const tools: McpTool[] = [];
  const failed: string[] = [];

  let q = service
    .from("org_mcp_servers")
    .select("name, url, secret_env")
    .eq("org_id", orgId)
    .eq("is_active", true)
    .order("sort_order");
  if (allow?.length) q = q.in("name", allow);

  const { data } = await q;
  for (const row of data ?? []) {
    const cfg: McpServerConfig = {
      name: String(row.name),
      url: String(row.url),
      secretEnv: row.secret_env ? String(row.secret_env) : null,
    };
    try {
      const { tools: ts } = await listTools(cfg);
      if (!ts.length) continue;
      servers.set(cfg.name, cfg);
      tools.push(...ts);
    } catch (e) {
      failed.push(cfg.name);
      console.error("[exam-agent] mcp listTools failed", cfg.name, e);
    }
  }
  return { tools, servers, failed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  let sandbox: ExamSandbox | null = null;

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "인증이 필요합니다." }, 401);

    const authed = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await authed.auth.getUser();
    const user = userRes?.user;
    if (!user) return json({ error: "세션이 유효하지 않습니다." }, 401);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");
    const sessionId = String(body.session_id ?? "");
    if (!sessionId) return json({ error: "session_id 가 필요합니다." }, 400);

    const service = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // (2) 세션 소유·상태 확인. 끝난 시험에서는 에이전트를 쓸 수 없다.
    const { data: session } = await service
      .from("exam_sessions")
      .select("id, org_id, exam_id, applicant_id, status, start_time")
      .eq("id", sessionId)
      .maybeSingle();
    if (!session) return json({ error: "시험 세션을 찾을 수 없습니다." }, 404);
    if (session.applicant_id !== user.id) {
      return json({ error: "본인 시험 세션이 아닙니다." }, 403);
    }
    if (session.status !== "in_progress") {
      return json({ error: "진행 중인 시험에서만 사용할 수 있습니다." }, 409);
    }

    const questionId = body.question_id ? String(body.question_id) : null;

    // 작업 공간 조회. question_id 가 NULL 인 행과 값이 있는 행을 구분해 찾는다.
    const findAgent = async () => {
      const q = service
        .from("exam_agent_sessions")
        .select("id, sandbox_id, status, turn_count, question_id, prompt_tokens, completion_tokens, env_snapshot")
        .eq("session_id", sessionId);
      const { data } = questionId
        ? await q.eq("question_id", questionId).maybeSingle()
        : await q.is("question_id", null).maybeSingle();
      return data;
    };

    if (action === "start") {
      let agent = await findAgent();

      // 이미 있고 살아 있으면 그대로 쓴다. 샌드박스가 죽었으면 새로 띄운다.
      if (agent && agent.sandbox_id && agent.status === "active") {
        try {
          sandbox = await connectSandbox(agent.sandbox_id);
          await sandbox.touch();
          const snap = (agent.env_snapshot ?? {}) as { shared_from?: unknown };
          return json({ agent_id: agent.id, reused: true, shared: !!snap.shared_from, task_files: readTaskFiles(agent.env_snapshot).length });
        } catch {
          await service
            .from("exam_agent_sessions")
            .update({ status: "expired" })
            .eq("id", agent.id);
          agent = { ...agent, status: "expired" };
        }
      }

      const { data: exam } = await service
        .from("exams").select("agent_env").eq("id", session.exam_id).maybeSingle();
      const env = (exam?.agent_env ?? {}) as Record<string, unknown>;

      // 문항 정보 — 픽스처 코드와 공유 작업 공간 묶음(answer_key.meta.workspace_group)
      const { data: qrow } = questionId
        ? await service.from("questions").select("code, answer_key").eq("id", questionId).maybeSingle()
        : { data: null };
      const group = workspaceGroupOf(qrow?.answer_key);

      // 연속 과제: 같은 묶음의 앞 단계 작업 공간이 살아 있으면 그 샌드박스를 이어서 쓴다(_shared/workspaceShare.ts).
      // 작업 공간 기록은 문항마다 따로 두므로 AI 대화·제출·채점은 문항별 그대로다.
      let shareRows: WorkspaceRow[] = [];
      let sharedFrom: WorkspaceRow | null = null;
      if (group) {
        type SibRow = {
          id: string; question_id: string | null; sandbox_id: string | null; status: string | null;
          last_active_at: string | null; env_snapshot: unknown;
          // 다대일 관계라 실제로는 객체로 오지만 타입 추론은 배열로 본다 — 둘 다 받는다
          questions: { answer_key: unknown } | { answer_key: unknown }[] | null;
        };
        const qOf = (r: SibRow) => (Array.isArray(r.questions) ? r.questions[0] : r.questions)?.answer_key;
        const { data: sib } = await service
          .from("exam_agent_sessions")
          .select("id, question_id, sandbox_id, status, last_active_at, env_snapshot, questions(answer_key)")
          .eq("session_id", sessionId);
        shareRows = ((sib ?? []) as unknown as SibRow[]).map((r) => ({
          id: r.id, question_id: r.question_id, sandbox_id: r.sandbox_id, status: r.status,
          last_active_at: r.last_active_at, group: workspaceGroupOf(qOf(r)),
          task_files: readTaskFiles(r.env_snapshot),
        }));
        for (const cand of sharedSandboxCandidates(shareRows, group, questionId)) {
          try {
            sandbox = await connectSandbox(cand.sandbox_id!);
            await sandbox.touch();
            sharedFrom = cand;
            break;
          } catch {
            // 사라진 샌드박스 — 다음 후보로
          }
        }
      }

      if (!sandbox) {
        sandbox = await createSandbox(
          {
            session_id: sessionId,
            question_id: questionId ?? "",
            org_id: String(session.org_id),
            ...(group ? { workspace_group: group } : {}),
          },
          typeof env.egress === "string" ? env.egress : undefined,
        );
      }

      // 실습 데이터. 문항 상당수는 "파일이 주어집니다"가 전제이고, 그 파일이
      // 없으면 문항을 풀 수가 없다. 샌드박스 안에서 바로 생성한다(Storage 경유
      // 없음) — supabase/fixtures/fixtures.py 참고.
      let fixtureLog = "";
      const docTaskFiles: TaskFile[] = [];
      if (questionId) {
        const code = qrow?.code ?? null;
        if (hasFixture(code)) {
          const r = await writeFixtures(sandbox, String(code), async (n) => {
            const { data } = await service
              .from("agent_scripts").select("content").eq("name", n).maybeSingle();
            return data?.content ?? null;
          });
          fixtureLog = r.log;
          if (!r.ok) console.error("[exam-agent] fixture failed", code, r.log);
        }

        // 문서 픽스처(question_fixtures)도 작업 폴더에 넣어 준다. 응시자가 받아
        // 다시 올리게 하면 과제와 무관한 수고만 늘어난다.
        const { data: docs } = await service
          .from("question_fixtures")
          .select("path, content")
          .eq("question_id", questionId)
          .order("sort_order");
        for (const d of docs ?? []) {
          try {
            await sandbox.writeFile(String(d.path), String(d.content));
            const enc = new TextEncoder().encode(String(d.content));
            docTaskFiles.push({ path: resolveWorkPath(String(d.path)), bytes: enc.byteLength, sha256: await sha256Hex(enc) });
          } catch (e) {
            console.error("[exam-agent] doc fixture write failed", d.path, e);
          }
        }
        if (docs?.length) {
          fixtureLog = [fixtureLog, `문서 ${docs.length}건 배치`].filter(Boolean).join(" · ");
        }
      }

      // 시스템이 넣어 준 과제 자료를 찍어 둔다. 응시자 화면에서 "과제 자료"로 구분하고,
      // 받은 자료를 그대로 제출하는 것을 막는 근거다(_shared/taskFiles.ts).
      // 이어 쓰는 작업 공간에는 응시자가 앞 단계에서 만든 파일이 섞여 있으므로 폴더를 훑지 않고,
      // 같은 묶음 문항들이 넣어 준 자료만 합친다.
      let task_files: TaskFile[] = [];
      if (sharedFrom) {
        task_files = mergeTaskFiles(...shareRows.filter((r) => r.group === group).map((r) => r.task_files), docTaskFiles);
      } else {
        try {
          for (const f of await sandbox.listFiles()) {
            if (f.isDir) continue;
            const b = await sandbox.downloadFile(f.path);
            task_files.push({ path: f.path, bytes: b.byteLength, sha256: await sha256Hex(b) });
          }
        } catch (e) {
          console.error("[exam-agent] task file snapshot failed", e);
        }
      }

      // 이 작업 공간이 실제로 어떤 환경에서 열렸는지. 채점·이의제기 때 근거다.
      const mcpAllow = Array.isArray(env.mcp) ? (env.mcp as string[]) : null;
      const loaded = await loadMcp(service, String(session.org_id), mcpAllow);
      const service_env = {
        egress: typeof env.egress === "string" ? env.egress : "open",
        web_search: searchEnabled(),
        mcp: [...loaded.servers.keys()],
        mcp_failed: loaded.failed,
        mcp_tools: loaded.tools.map((t) => t.exposedName),
        template: Deno.env.get("E2B_TEMPLATE") ? "custom" : "base",
        task_files,
        workspace_group: group,
        shared_from: sharedFrom?.id ?? null,
        at: new Date().toISOString(),
      };

      if (agent) {
        const { error } = await service
          .from("exam_agent_sessions")
          .update({
            sandbox_id: sandbox.id,
            status: "active",
            last_active_at: new Date().toISOString(),
          })
          .eq("id", agent.id);
        if (error) throw error;
        await snapshotEnv(service, agent.id, service_env);
        return json({ agent_id: agent.id, reused: false, shared: !!sharedFrom, fixture: fixtureLog || null, task_files: task_files.length });
      }

      const { data: created, error } = await service
        .from("exam_agent_sessions")
        .insert({
          session_id: sessionId,
          question_id: questionId,
          sandbox_id: sandbox.id,
          sandbox_provider: "e2b",
          status: "active",
        })
        .select("id")
        .single();
      if (error || !created) throw error ?? new Error("작업 공간 생성 실패");
      await snapshotEnv(service, created.id, service_env);
      return json({ agent_id: created.id, reused: false, shared: !!sharedFrom, fixture: fixtureLog || null, task_files: task_files.length });
    }

    // start 외의 동작은 모두 기존 작업 공간이 있어야 한다.
    const agent = await findAgent();
    if (!agent) return json({ error: "작업 공간이 없습니다. 먼저 시작하십시오." }, 409);
    if (!agent.sandbox_id) return json({ error: "샌드박스가 준비되지 않았습니다." }, 409);

    if (action === "close") {
      // 연속 과제에서 같은 샌드박스를 쓰는 다른 단계가 살아 있으면 샌드박스는 그대로 두고 이 기록만 닫는다
      const { data: same } = await service
        .from("exam_agent_sessions").select("id, sandbox_id, status").eq("sandbox_id", agent.sandbox_id);
      if (canDisposeSandbox(agent.sandbox_id, same ?? [], agent.id)) {
        try {
          sandbox = await connectSandbox(agent.sandbox_id);
          await sandbox.dispose();
        } catch {
          // 이미 사라진 샌드박스는 성공으로 본다
        }
      }
      sandbox = null;
      await service
        .from("exam_agent_sessions")
        .update({ status: "closed", closed_at: new Date().toISOString() })
        .eq("id", agent.id);
      return json({ ok: true });
    }

    try {
      sandbox = await connectSandbox(agent.sandbox_id);
      await sandbox.touch();
    } catch {
      await service.from("exam_agent_sessions").update({ status: "expired" }).eq("id", agent.id);
      return json(
        { error: "샌드박스 수명이 끝났습니다. 작업 공간을 다시 시작하십시오.", expired: true },
        409,
      );
    }

    const taskFiles = readTaskFiles(agent.env_snapshot);
    const listMarked = async () => markTaskFiles(await sandbox!.listFiles().catch(() => []), taskFiles);

    if (action === "files") {
      const path = typeof body.path === "string" ? body.path : undefined;
      const files = markTaskFiles(await sandbox.listFiles(path), taskFiles);
      return json({ files });
    }

    if (action === "submitted") {
      // 답안 칸이 "지금 제출된 결과물"을 다시 그릴 때 쓴다.
      const { data } = await service
        .from("exam_agent_artifacts").select("sandbox_path")
        .eq("agent_id", agent.id).eq("submitted", true);
      return json({ paths: (data ?? []).map((r) => String(r.sandbox_path)) });
    }

    if (action === "unsubmit") {
      // 답안 칸에서 체크를 끈다. 저장한 파일은 그대로 두고 채점 대상에서만 뺀다(ai-grade 는 submitted=true 만 본다).
      let abs: string;
      try {
        abs = resolveWorkPath(String(body.path ?? ""));
      } catch (e) {
        return json({ error: e instanceof SandboxPathError ? e.message : "경로 오류" }, 400);
      }
      await service.from("exam_agent_artifacts").update({ submitted: false })
        .eq("agent_id", agent.id).eq("sandbox_path", abs);
      return json({ ok: true });
    }

    if (action === "upload") {
      // 응시자가 자기 PC 파일을 작업 폴더로 올린다. 과제 자료를 직접 들고
      // 오는 문항이 있고, 그걸 못 하면 샌드박스가 반쪽이 된다.
      const name = String(body.name ?? "").trim();
      const b64 = String(body.content_base64 ?? "");
      if (!name || !b64) return json({ error: "name 과 content_base64 가 필요합니다." }, 400);

      let bytes: Uint8Array;
      try {
        const bin = atob(b64);
        bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      } catch {
        return json({ error: "파일 인코딩이 올바르지 않습니다." }, 400);
      }
      if (bytes.byteLength > MAX_UPLOAD_BYTES) {
        return json({ error: "업로드 파일이 너무 큽니다(10MB 초과)." }, 400);
      }

      // 경로 탈출은 resolveWorkPath 가 막지만, 올라온 이름에서 디렉터리 성분을
      // 먼저 떼어 낸다 — 업로드가 작업 폴더 구조를 헤집을 이유가 없다.
      const safe = (name.split("/").pop() || "upload.bin").replace(/[^\w.\-]/g, "_");
      try {
        await sandbox.writeBytes(`uploads/${safe}`, bytes);
      } catch (e) {
        return json(
          { error: e instanceof SandboxPathError ? e.message : "파일을 쓰지 못했습니다." },
          400,
        );
      }

      // 올린 사실도 과정 기록이다 — 무엇을 들고 왔는지가 채점에 쓰인다.
      const { data: last } = await service
        .from("exam_agent_events").select("seq")
        .eq("agent_id", agent.id).order("seq", { ascending: false }).limit(1).maybeSingle();
      await service.from("exam_agent_events").insert({
        agent_id: agent.id,
        seq: Number(last?.seq ?? 0) + 1,
        role: "user",
        kind: "file_write",
        content: { uploaded: `uploads/${safe}`, bytes: bytes.byteLength },
      });

      const files = await listMarked();
      return json({ ok: true, path: `uploads/${safe}`, bytes: bytes.byteLength, files });
    }

    if (action === "preview") {
      // 응시자가 자기 산출물(차트·HTML·표)을 시험 화면 안에서 바로 본다. 보기만 하므로 과정 기록에는 남기지 않는다.
      const rel = String(body.path ?? "");
      let bytes: Uint8Array;
      try {
        bytes = await sandbox.downloadFile(rel);
      } catch (e) {
        return json({ error: e instanceof SandboxPathError ? e.message : "파일을 읽지 못했습니다." }, 400);
      }
      const name = rel.split("/").pop() || rel;
      const allowed = previewAllowed(name, bytes.byteLength);
      if (!allowed.ok) {
        return json({
          ok: false, name, bytes: bytes.byteLength, reason: allowed.reason,
          error: allowed.reason === "too_large" ? "파일이 커서 미리보기 대신 제출 후 채점 화면에서 확인합니다." : "이 형식은 미리보기를 지원하지 않습니다.",
        });
      }
      return json({ ok: true, name, kind: allowed.kind, mime: mimeOf(name), bytes: bytes.byteLength, content_base64: bytesToBase64(bytes) });
    }

    if (action === "download") {
      // 응시자가 작업 폴더의 파일을 자기 PC 로 내려받는다(형식 제한 없음, 10MB 까지). 보기와 같이 과정 기록에는 남기지 않는다.
      const rel = String(body.path ?? "");
      let bytes: Uint8Array;
      try {
        bytes = await sandbox.downloadFile(rel);
      } catch (e) {
        return json({ error: e instanceof SandboxPathError ? e.message : "파일을 읽지 못했습니다." }, 400);
      }
      const name = rel.split("/").pop() || rel;
      if (bytes.byteLength > DOWNLOAD_MAX_BYTES) {
        return json({ ok: false, name, bytes: bytes.byteLength, error: "10MB 를 넘는 파일은 내려받을 수 없습니다." });
      }
      return json({ ok: true, name, mime: mimeOf(name), bytes: bytes.byteLength, content_base64: bytesToBase64(bytes) });
    }

    if (action === "submit") {
      const rel = String(body.path ?? "");
      let abs: string;
      try {
        abs = resolveWorkPath(rel);
      } catch (e) {
        return json({ error: e instanceof SandboxPathError ? e.message : "경로 오류" }, 400);
      }

      const bytes = await sandbox.downloadFile(abs);
      if (bytes.byteLength > MAX_SUBMIT_BYTES) {
        return json({ error: "제출 파일이 너무 큽니다(20MB 초과)." }, 400);
      }
      const sha256 = await sha256Hex(bytes);
      // 받은 과제 자료를 그대로 내는 것은 결과물이 아니다. 고쳐 쓴 파일은 받는다.
      if (isUnmodifiedTaskFile(abs, sha256, taskFiles)) {
        return json({ error: "과제 자료는 그대로 제출할 수 없습니다. 작업한 결과 파일을 제출해 주세요." }, 400);
      }

      // answer-files 버킷은 <session_id>/... 규약을 쓴다(0017). 작업 공간(문항)과 원래 경로마다
      // 다른 키를 써서, 다른 문항의 같은 이름 파일·길이가 같은 한글 이름이 서로 덮어쓰지 않게 한다.
      const relPath = relativeWorkPath(abs);
      const pathHash = await sha256Hex(new TextEncoder().encode(relPath));
      const storagePath = submittedStorageKey(sessionId, String(agent.question_id ?? agent.id), relPath, pathHash);
      const { error: upErr } = await service.storage
        .from("answer-files")
        .upload(storagePath, bytes, { upsert: true });
      if (upErr) {
        console.error("[exam-agent] upload failed", upErr);
        return json({ error: "파일 저장에 실패했습니다." }, 500);
      }

      const { error: artErr } = await service.from("exam_agent_artifacts").upsert(
        {
          agent_id: agent.id,
          sandbox_path: abs,
          storage_path: storagePath,
          bytes: bytes.byteLength,
          sha256,
          submitted: true,
        },
        { onConflict: "agent_id,sandbox_path" },
      );
      if (artErr) {
        console.error("[exam-agent] artifact upsert failed", artErr);
        return json({ error: "제출 기록에 실패했습니다." }, 500);
      }

      return json({ ok: true, storage_path: storagePath, bytes: bytes.byteLength });
    }

    if (action !== "chat") return json({ error: "알 수 없는 action" }, 400);

    if ((agent.turn_count ?? 0) >= MAX_TURNS_PER_QUESTION) {
      return json({ error: `이 문항에서 사용할 수 있는 대화 횟수(${MAX_TURNS_PER_QUESTION}회)를 모두 썼습니다.` }, 429);
    }

    const userText = String(body.message ?? "").trim();
    if (!userText) return json({ error: "메시지가 비었습니다." }, 400);

    // 문항 본문은 응시자용 뷰에서 가져온다 — questions 를 직접 읽으면
    // answer_key(정답·루브릭)가 함께 올라와 프롬프트에 섞일 수 있다.
    let ctx: AgentContext = { questionContent: "(문항 정보 없음)", questionType: "work_based" };
    if (agent.question_id) {
      const { data: q } = await service
        .from("questions_public")
        .select("content, type")
        .eq("id", agent.question_id)
        .maybeSingle();
      if (q) ctx = { questionContent: q.content, questionType: q.type };
    }

    const { data: events } = await service
      .from("exam_agent_events")
      .select("seq, role, kind, content")
      .eq("agent_id", agent.id)
      .order("seq", { ascending: true });

    const lastSeq = events?.length ? Number(events[events.length - 1].seq) : 0;
    const recorder = makeRecorder(service, agent.id, lastSeq);
    const history = historyFromEvents(events ?? []);

    // 에이전트가 작업 폴더 상태를 알고 시작해야 "무슨 파일이 있나요" 왕복이 준다.
    ctx.files = (await sandbox.listFiles().catch(() => []))
      .filter((f) => !f.isDir)
      .map((f) => f.path.replace(`${WORK_DIR}/`, ""))
      .slice(0, 40);

    // 스킬: 이 조직이 에이전트에게 따르게 할 추가 지시문. 없으면 생략한다.
    const { data: skills } = await service
      .from("org_agent_skills")
      .select("name, body")
      .eq("org_id", session.org_id)
      .eq("is_active", true)
      .order("sort_order");
    if (skills?.length) {
      ctx.skills = skills.map((k) => ({ name: String(k.name), body: String(k.body) }));
    }

    const { data: exam } = await service
      .from("exams").select("agent_env").eq("id", session.exam_id).maybeSingle();
    const env = (exam?.agent_env ?? {}) as Record<string, unknown>;
    const mcp = await loadMcp(
      service,
      String(session.org_id),
      Array.isArray(env.mcp) ? (env.mcp as string[]) : null,
    );
    if (mcp.servers.size) ctx.mcpServers = [...mcp.servers.keys()];

    const result = await runTurn({ ctx, history, userText, sandbox, recorder, mcp });

    // 산출물 목록 갱신(제출 전 상태). 실패해도 대화는 성공으로 돌려준다 —
    // 과정 로그는 이미 남았고, 목록은 files 로 다시 받을 수 있다.
    for (const p of new Set(result.createdPaths)) {
      try {
        const { error } = await service.from("exam_agent_artifacts").upsert(
          { agent_id: agent.id, sandbox_path: resolveWorkPath(p) },
          { onConflict: "agent_id,sandbox_path", ignoreDuplicates: true },
        );
        if (error) console.error("[exam-agent] artifact note failed", error);
      } catch (e) {
        console.error("[exam-agent] artifact path rejected", e);
      }
    }

    await service
      .from("exam_agent_sessions")
      .update({
        turn_count: (agent.turn_count ?? 0) + 1,
        prompt_tokens: (agent.prompt_tokens ?? 0) + result.usage.prompt,
        completion_tokens: (agent.completion_tokens ?? 0) + result.usage.completion,
        last_active_at: new Date().toISOString(),
      })
      .eq("id", agent.id);

    const files = await listMarked();

    return json({
      reply: result.reply,
      files,
      truncated: result.truncated,
      turns_left: MAX_TURNS_PER_QUESTION - ((agent.turn_count ?? 0) + 1),
    });
  } catch (e) {
    console.error("[exam-agent] failed", e);
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: `처리 중 오류가 발생했습니다: ${msg}` }, 500);
  }
});
