import { env } from "cloudflare:workers";
import { normalizeCodexCategory } from "../../codexTaxonomy";
import { librarianParameters, librarianResponse, readLibrarianCompletion, type LibrarianSettings } from "../ai/librarianCompletion";

type Provider = { baseUrl: string; apiKey: string; defaultModel: string; librarianModel: string };
type Agent = LibrarianSettings;
type RunStatus = "running" | "waiting_user" | "checkpoint" | "paused" | "completed";
const OPEN = "<WORLD_AGENT_JSON>";
const CLOSE = "</WORLD_AGENT_JSON>";

async function ensureTables() {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, goal TEXT NOT NULL, brief_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'running', phase TEXT NOT NULL DEFAULT '理解目标', decisions_json TEXT NOT NULL DEFAULT '[]', questions_json TEXT NOT NULL DEFAULT '[]', step_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, position INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', result_summary TEXT NOT NULL DEFAULT '')`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_drafts (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, project_id INTEGER NOT NULL, operation TEXT NOT NULL DEFAULT 'create', target_entry_id INTEGER, category TEXT NOT NULL, name TEXT NOT NULL, summary TEXT NOT NULL, relations_json TEXT NOT NULL DEFAULT '[]', impact TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', source_task TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_worldbuilding_runs_project_updated ON worldbuilding_runs(project_id, updated_at)"),
    env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_worldbuilding_tasks_run_position ON worldbuilding_tasks(run_id, position)"),
    env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_worldbuilding_drafts_run_category_name ON worldbuilding_drafts(run_id, category, name)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_worldbuilding_drafts_project_status ON worldbuilding_drafts(project_id, status)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_worldbuilding_messages_run_created ON worldbuilding_messages(run_id, created_at)"),
  ]);
  const columns = await env.DB.prepare("PRAGMA table_info(worldbuilding_drafts)").all<{ name: string }>();
  const names = new Set(columns.results.map((column) => column.name));
  if (!names.has("operation")) await env.DB.prepare("ALTER TABLE worldbuilding_drafts ADD COLUMN operation TEXT NOT NULL DEFAULT 'create'").run();
  if (!names.has("target_entry_id")) await env.DB.prepare("ALTER TABLE worldbuilding_drafts ADD COLUMN target_entry_id INTEGER").run();
  if (!names.has("impact")) await env.DB.prepare("ALTER TABLE worldbuilding_drafts ADD COLUMN impact TEXT NOT NULL DEFAULT ''").run();
}

function completionUrl(baseUrl: string) { const clean = baseUrl.replace(/\/+$/, ""); return /\/chat\/completions$/i.test(clean) ? clean : `${clean}/chat/completions`; }
function jsonList(value: unknown) { return Array.isArray(value) ? value : []; }
function strings(value: unknown, limit = 100) { return jsonList(value).slice(0, limit).map(String).map((item) => item.trim()).filter(Boolean); }
function parseJson(value: unknown, fallback: unknown = []) { try { return JSON.parse(String(value)) as unknown; } catch { return fallback; } }

async function readRun(runId: number) {
  const run = await env.DB.prepare(`SELECT id, project_id AS projectId, goal, brief_json AS briefJson, status, phase,
    decisions_json AS decisionsJson, questions_json AS questionsJson, step_count AS stepCount, created_at AS createdAt, updated_at AS updatedAt
    FROM worldbuilding_runs WHERE id = ?`).bind(runId).first<{projectId:number; goal:string; phase:string; stepCount:number; briefJson:string; decisionsJson:string; questionsJson:string}>();
  if (!run) return null;
  const [tasks, drafts, messages] = await Promise.all([
    env.DB.prepare("SELECT id, position, title, description, status, result_summary AS resultSummary FROM worldbuilding_tasks WHERE run_id = ? ORDER BY position").bind(runId).all(),
    env.DB.prepare("SELECT id, operation, target_entry_id AS targetEntryId, category, name, summary, relations_json AS relationsJson, impact, status, source_task AS sourceTask, updated_at AS updatedAt FROM worldbuilding_drafts WHERE run_id = ? ORDER BY id").bind(runId).all<Record<string, unknown>>(),
    env.DB.prepare("SELECT id, role, content, created_at AS createdAt FROM worldbuilding_messages WHERE run_id = ? ORDER BY id DESC LIMIT 60").bind(runId).all(),
  ]);
  return {
    ...run, brief: parseJson(run.briefJson, {}), decisions: parseJson(run.decisionsJson), questions: parseJson(run.questionsJson), briefJson: undefined, decisionsJson: undefined, questionsJson: undefined,
    tasks: tasks.results, drafts: drafts.results.map((item) => ({ ...item, category: normalizeCodexCategory(String(item.category), String(item.name), String(item.summary)), relations: parseJson(item.relationsJson), relationsJson: undefined })), messages: messages.results.reverse(),
  };
}

function parseAgent(raw: string) {
  const start = raw.indexOf(OPEN); if (start < 0) throw new Error("图书管理员没有返回可执行的任务结果");
  const tail = raw.slice(start + OPEN.length); const text = (tail.includes(CLOSE) ? tail.slice(0, tail.indexOf(CLOSE)) : tail).trim();
  const value = JSON.parse(text) as Record<string, unknown>;
  const requested = String(value.status ?? "running");
  const status: RunStatus = ["running", "waiting_user", "checkpoint", "completed"].includes(requested) ? requested as RunStatus : "running";
  const plan = jsonList(value.plan).slice(0, 40).map((item, position) => { const task = item && typeof item === "object" ? item as Record<string, unknown> : {}; const state = String(task.status ?? "pending"); return { position, title: String(task.title ?? `任务 ${position + 1}`).slice(0, 160), description: String(task.description ?? "").slice(0, 2000), status: ["pending", "in_progress", "completed"].includes(state) ? state : "pending", resultSummary: String(task.resultSummary ?? "").slice(0, 3000) }; });
  const drafts = jsonList(value.drafts).slice(0, 40).map((item) => { const draft = item && typeof item === "object" ? item as Record<string, unknown> : {}; const name = String(draft.name ?? "未命名条目").trim().slice(0, 120); const summary = String(draft.summary ?? "").trim().slice(0, 16000); const targetEntryId = Number(draft.targetEntryId); const operation = draft.operation === "update" ? "update" as const : "create" as const; return { operation, ...(operation === "update" && Number.isFinite(targetEntryId) ? { targetEntryId } : {}), category: normalizeCodexCategory(String(draft.category ?? "未分类").trim().slice(0, 240), name, summary), name, summary, relations: strings(draft.relations, 80), impact: String(draft.impact ?? "").trim().slice(0, 6000), sourceTask: String(draft.sourceTask ?? "").slice(0, 160) }; }).filter((item) => item.name && item.summary);
  return { status, phase: String(value.phase ?? "世界构建").slice(0, 120), message: String(value.message ?? "已完成一步世界构建设计。").slice(0, 12000), questions: strings(value.questions, 8), decisions: strings(value.decisions, 100), plan, drafts };
}

async function runStep(runId: number, userMessage: string, onDelta: (text: string) => void, signal: AbortSignal) {
  const state = await readRun(runId); if (!state) throw new Error("找不到世界构建任务");
  const projectId = Number(state.projectId);
  if (userMessage.trim()) await env.DB.prepare("INSERT INTO worldbuilding_messages (run_id, role, content) VALUES (?, 'user', ?)").bind(runId, userMessage.trim().slice(0, 16000)).run();
  const [provider, agent, project, codex, chapterMemory, tasks, drafts, messages] = await Promise.all([
    env.DB.prepare("SELECT base_url AS baseUrl, api_key AS apiKey, default_model AS defaultModel, librarian_model AS librarianModel FROM provider_settings WHERE id = 1").first<Provider>(),
    env.DB.prepare("SELECT system_prompt AS systemPrompt, temperature, reasoning_effort AS reasoningEffort, max_output_tokens AS maxOutputTokens, stream FROM agent_settings WHERE agent_key = 'librarian'").first<Agent>(),
    env.DB.prepare("SELECT id, title, genre, premise FROM projects WHERE id = ?").bind(projectId).first(),
    env.DB.prepare("SELECT id, category, name, summary, facts_json AS factsJson, source FROM codex_entries WHERE project_id = ? ORDER BY category, name LIMIT 240").bind(projectId).all(),
    env.DB.prepare("SELECT chapter_number AS chapterNumber, summary, events_json AS eventsJson FROM chapter_memories WHERE project_id = ? ORDER BY chapter_number DESC LIMIT 40").bind(projectId).all(),
    env.DB.prepare("SELECT position, title, description, status, result_summary AS resultSummary FROM worldbuilding_tasks WHERE run_id = ? ORDER BY position").bind(runId).all(),
    env.DB.prepare("SELECT id, operation, target_entry_id AS targetEntryId, category, name, summary, relations_json AS relationsJson, impact, status, source_task AS sourceTask FROM worldbuilding_drafts WHERE run_id = ? AND status = 'draft' ORDER BY id LIMIT 240").bind(runId).all(),
    env.DB.prepare("SELECT role, content FROM worldbuilding_messages WHERE run_id = ? ORDER BY id DESC LIMIT 16").bind(runId).all(),
  ]);
  if (!provider?.baseUrl || !agent || !project) throw new Error("图书管理员或模型连接尚未正确配置");
  if (!provider.apiKey && !/localhost|127\.0\.0\.1/i.test(provider.baseUrl)) throw new Error("请先保存 API Key");
  const model = provider.librarianModel || provider.defaultModel; if (!model) throw new Error("请先为图书管理员配置模型");
  const protocol = `你是统一的世界百科图书管理员 Agent。用户可能只是询问设定，也可能要求从零构建世界、修改现有词条、增加新词条或进行涉及多个词条的一致性维护。先判断任务规模：纯问答可以直接回答并 status=completed、drafts=[]；涉及百科变更时，必须主动制定计划，读取正式百科、章节记忆和当前草稿，发现依赖后逐步完成。你拥有这些逻辑工具：检索和读取正式百科、更新完整计划、创建或修订多条百科草稿、记录决定、分析对正史与关联词条的影响、提出高影响问题、提交检查点。低影响问题自行做可逆假设并记录；只有会改变类型、时代、世界硬规则、主角核心身份或主题的高影响决定才询问用户。

每条草稿必须明确 operation。新增用 create；修改用 update，并必须填写正式百科中的 targetEntryId。修改草稿要返回完整的新目录、标题和正文，而不是差异片段。一次任务可以同时产生任意多条草稿，drafts 必须始终返回当前任务全部待确认草稿的完整最新版，不能只返回本轮新增或刚修改的一条。草稿必须具体、可直接入库、彼此一致，并说明 impact。目录必须以以下稳定顶级目录之一开头：世界总览、核心概念、人物、势力与组织、地理、历史与时间线、力量体系；使用“ / ”增加任意级子目录。不要创造新的顶级目录。不要输出思维过程。

你可以在用户明确授权后把草稿写入正式百科，但当前步骤绝不能自行假定授权。正式写入由系统在收到用户确认后代表你执行；未确认前只能操作草稿区。

严格在回复末尾输出：
${OPEN}
{"status":"running|waiting_user|checkpoint|completed","phase":"当前阶段","message":"给用户看的回答或进展说明","questions":[],"decisions":[],"plan":[{"title":"任务","description":"完成标准","status":"pending|in_progress|completed","resultSummary":"已完成时填写"}],"drafts":[{"operation":"create|update","targetEntryId":"update 时填写正式词条数字 ID，create 时省略","category":"顶级目录 / 可选子目录","name":"标题","summary":"可直接写入的完整累计内容","relations":["依赖或关系"],"impact":"对关联词条、正史章节与伏笔的影响","sourceTask":"任务标题"}]}
${CLOSE}
计划必须始终返回完整最新版。需要用户回答时 status=waiting_user；形成一组可审核草稿时 status=checkpoint；纯问答或全部任务完成时 status=completed。`;
  const context = [`【任务目标】\n${state.goal}`, `【创作简报】\n${JSON.stringify(state.brief)}`, `【当前状态】\n${JSON.stringify({ phase: state.phase, stepCount: state.stepCount, decisions: state.decisions, questions: state.questions })}`, `【当前完整计划】\n${JSON.stringify(tasks.results)}`, `【百科草稿区】\n${JSON.stringify(drafts.results)}`, `【正式世界百科】\n${JSON.stringify(codex.results)}`, `【已确认章节记忆】\n${JSON.stringify(chapterMemory.results)}`, `【最近任务对话】\n${JSON.stringify(messages.results.reverse())}`].join("\n\n");
  const payload: Record<string, unknown> = { model, messages: [{ role: "system", content: `${agent.systemPrompt}\n\n${protocol}` }, { role: "system", content: context }, { role: "user", content: userMessage.trim() || "继续执行计划中的下一项未完成任务。" }], ...librarianParameters(agent) };
  if (agent.reasoningEffort && agent.reasoningEffort !== "off") payload.reasoning_effort = agent.reasoningEffort;
  const started = Date.now(); let logId = 0; let raw = "";
  try {
    logId = (await env.DB.prepare("INSERT INTO ai_call_logs (project_id, agent_key, status, model, user_input, api_input_json) VALUES (?, 'librarian', 'running', ?, ?, ?) RETURNING id").bind(projectId, model, userMessage || `世界构建 Agent 第 ${Number(state.stepCount) + 1} 步`, JSON.stringify(payload, null, 2)).first<{ id: number }>())?.id ?? 0;
    const call = (body: Record<string, unknown>) => fetch(completionUrl(provider.baseUrl), { method: "POST", headers: { "content-type": "application/json", ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}) }, body: JSON.stringify(body), signal });
    let response = await call(payload); let used = payload;
    if (!response.ok && response.status === 400 && "reasoning_effort" in payload) { used = { ...payload }; delete used.reasoning_effort; response = await call(used); }
    if (!response.ok) throw new Error(`模型服务返回 ${response.status}：${(await response.text()).slice(0, 1200)}`);
    raw = await readLibrarianCompletion(response, Boolean(used.stream), (delta) => { raw += delta; onDelta(delta); }, signal);
    signal.throwIfAborted();
    const result = parseAgent(raw); const previousDecisions = strings(state.decisions); const decisions = [...new Set([...previousDecisions, ...result.decisions])].slice(-300);
    let status = result.questions.length ? "waiting_user" as RunStatus : result.status;
    const nextStepCount = Number(state.stepCount) + 1;
    if (status === "running" && nextStepCount % 5 === 0 && (drafts.results.length + result.drafts.length) > 0) status = "checkpoint";
    await env.DB.batch([
      env.DB.prepare("UPDATE worldbuilding_runs SET status = ?, phase = ?, decisions_json = ?, questions_json = ?, step_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, result.phase, JSON.stringify(decisions), JSON.stringify(result.questions), nextStepCount, runId),
      env.DB.prepare("INSERT INTO worldbuilding_messages (run_id, role, content) VALUES (?, 'agent', ?)").bind(runId, result.message),
      env.DB.prepare("DELETE FROM worldbuilding_tasks WHERE run_id = ?").bind(runId),
    ]);
    if (result.plan.length) await env.DB.batch(result.plan.map((task) => env.DB.prepare("INSERT INTO worldbuilding_tasks (run_id, position, title, description, status, result_summary) VALUES (?, ?, ?, ?, ?, ?)").bind(runId, task.position, task.title, task.description, task.status, task.resultSummary)));
    await env.DB.prepare("UPDATE worldbuilding_drafts SET status = 'discarded', updated_at = CURRENT_TIMESTAMP WHERE run_id = ? AND status = 'draft'").bind(runId).run();
    for (const draft of result.drafts) {
      let targetEntryId = draft.targetEntryId ?? null;
      if (draft.operation === "update" && !targetEntryId) targetEntryId = (await env.DB.prepare("SELECT id FROM codex_entries WHERE project_id = ? AND category = ? AND name = ? LIMIT 1").bind(projectId, draft.category, draft.name).first<{ id: number }>())?.id ?? null;
      await env.DB.prepare(`INSERT INTO worldbuilding_drafts (run_id, project_id, operation, target_entry_id, category, name, summary, relations_json, impact, status, source_task) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)
        ON CONFLICT(run_id, category, name) DO UPDATE SET operation = excluded.operation, target_entry_id = excluded.target_entry_id, summary = excluded.summary, relations_json = excluded.relations_json, impact = excluded.impact, source_task = excluded.source_task, status = 'draft', updated_at = CURRENT_TIMESTAMP`).bind(runId, projectId, draft.operation, targetEntryId, draft.category, draft.name, draft.summary, JSON.stringify(draft.relations), draft.impact, draft.sourceTask).run();
    }
    if (logId) await env.DB.prepare("UPDATE ai_call_logs SET status = 'success', api_input_json = ?, output_text = ?, parsed_output_json = ?, duration_ms = ? WHERE id = ?").bind(JSON.stringify(used, null, 2), raw, JSON.stringify(result, null, 2), Date.now() - started, logId).run();
    return await readRun(runId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "世界构建步骤失败";
    if (logId) await env.DB.prepare("UPDATE ai_call_logs SET status = 'error', output_text = ?, error_message = ?, duration_ms = ? WHERE id = ?").bind(raw, message, Date.now() - started, logId).run().catch(() => undefined);
    throw error;
  }
}

export async function GET(request: Request) {
  try { await ensureTables(); const url = new URL(request.url); const projectId = Number(url.searchParams.get("projectId")); const runId = Number(url.searchParams.get("runId")); const run = Number.isFinite(runId) ? { id: runId } : await env.DB.prepare("SELECT id FROM worldbuilding_runs WHERE project_id = ? ORDER BY id DESC LIMIT 1").bind(projectId).first<{ id: number }>(); return Response.json({ run: run?.id ? await readRun(run.id) : null }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "读取世界构建任务失败" }, { status: 500 }); }
}

export async function POST(request: Request) {
  try {
    await ensureTables(); const input = await request.json() as Record<string, unknown>; const action = String(input.action ?? "");
    if (action === "start") {
      const projectId = Number(input.projectId); const goal = String(input.goal ?? "").trim().slice(0, 16000); const brief = input.brief && typeof input.brief === "object" ? input.brief : {};
      if (!Number.isFinite(projectId) || !goal) return Response.json({ error: "请填写世界构建目标" }, { status: 400 });
      const created = await env.DB.prepare("INSERT INTO worldbuilding_runs (project_id, goal, brief_json) VALUES (?, ?, ?) RETURNING id").bind(projectId, goal, JSON.stringify(brief)).first<{ id: number }>();
      if (!created?.id) throw new Error("无法创建世界构建任务");
      await env.DB.prepare("INSERT INTO worldbuilding_messages (run_id, role, content) VALUES (?, 'user', ?)").bind(created.id, goal).run();
      return Response.json({ run: await readRun(created.id) });
    }
    const runId = Number(input.runId); if (!Number.isFinite(runId)) return Response.json({ error: "世界构建任务无效" }, { status: 400 });
    if (action === "step") return await librarianResponse(request, async (onDelta, signal) => ({ run: await runStep(runId, String(input.message ?? ""), onDelta, signal) }));
    if (action === "pause") { await env.DB.prepare("UPDATE worldbuilding_runs SET status = 'paused', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(runId).run(); return Response.json({ run: await readRun(runId) }); }
    if (action === "resume") { await env.DB.prepare("UPDATE worldbuilding_runs SET status = 'running', questions_json = '[]', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(runId).run(); return Response.json({ run: await readRun(runId) }); }
    if (action === "updateDraft") { const name = String(input.name ?? "未命名条目").slice(0, 120); const summary = String(input.summary ?? "").slice(0, 16000); const category = normalizeCodexCategory(String(input.category ?? "未分类").slice(0, 240), name, summary); const impact = String(input.impact ?? "").slice(0, 6000); await env.DB.prepare("UPDATE worldbuilding_drafts SET category = ?, name = ?, summary = ?, impact = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND run_id = ?").bind(category, name, summary, impact, Number(input.draftId), runId).run(); return Response.json({ run: await readRun(runId) }); }
    if (action === "discardDraft") { await env.DB.prepare("UPDATE worldbuilding_drafts SET status = 'discarded', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND run_id = ?").bind(Number(input.draftId), runId).run(); return Response.json({ run: await readRun(runId) }); }
    if (action === "authorizeCommit") {
      if (input.userAuthorized !== true) return Response.json({ error: "写入正式百科前需要用户明确同意" }, { status: 403 });
      const state = await readRun(runId); if (!state) throw new Error("找不到世界构建任务"); const projectId = Number(state.projectId);
      const ids = Array.isArray(input.draftIds) ? input.draftIds.map(Number).filter(Number.isFinite) : [];
      const candidates = (state.drafts as Record<string, unknown>[]).filter((draft) => draft.status === "draft" && (ids.length === 0 || ids.includes(Number(draft.id))));
      if (!candidates.length) return Response.json({ error: "没有可写入的待确认草稿" }, { status: 400 });
      const writes = [];
      for (const draft of candidates) {
        const category = normalizeCodexCategory(String(draft.category), String(draft.name), String(draft.summary));
        const operation = draft.operation === "update" ? "update" : "create";
        let targetEntryId = Number(draft.targetEntryId);
        if (operation === "update" && !Number.isFinite(targetEntryId)) targetEntryId = Number((await env.DB.prepare("SELECT id FROM codex_entries WHERE project_id = ? AND category = ? AND name = ? LIMIT 1").bind(projectId, category, draft.name).first<{ id: number }>())?.id);
        if (operation === "update") {
          const target = Number.isFinite(targetEntryId) ? await env.DB.prepare("SELECT id FROM codex_entries WHERE id = ? AND project_id = ?").bind(targetEntryId, projectId).first<{ id: number }>() : null;
          if (!target) return Response.json({ error: `草稿“${draft.name}”找不到要修改的正式词条，请让图书管理员重新核对` }, { status: 409 });
          writes.push(env.DB.prepare("UPDATE codex_entries SET category = ?, name = ?, summary = ?, revision = revision + 1, source = '图书管理员 Agent 经用户授权写入', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ?").bind(category, draft.name, draft.summary, target.id, projectId));
        } else {
          const duplicate = await env.DB.prepare("SELECT id FROM codex_entries WHERE project_id = ? AND category = ? AND name = ? LIMIT 1").bind(projectId, category, draft.name).first<{ id: number }>();
          if (duplicate) return Response.json({ error: `正式百科中已存在“${draft.name}”，请让图书管理员改为修改操作` }, { status: 409 });
          writes.push(env.DB.prepare("INSERT INTO codex_entries (project_id, category, name, summary, visibility, facts_json, source) VALUES (?, ?, ?, ?, 'author', '[]', '图书管理员 Agent 经用户授权写入')").bind(projectId, category, draft.name, draft.summary));
        }
        writes.push(env.DB.prepare("UPDATE worldbuilding_drafts SET category = ?, status = 'committed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND run_id = ?").bind(category, draft.id, runId));
      }
      const remaining = (state.drafts as Record<string, unknown>[]).filter((draft) => draft.status === "draft" && !candidates.some((candidate) => Number(candidate.id) === Number(draft.id))).length;
      const hasOpenTasks = (state.tasks as Record<string, unknown>[]).some((task) => task.status !== "completed");
      const nextStatus = remaining ? "checkpoint" : hasOpenTasks ? "running" : "completed";
      await env.DB.batch([...writes, env.DB.prepare("UPDATE worldbuilding_runs SET status = ?, questions_json = '[]', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(nextStatus, runId), env.DB.prepare("INSERT INTO worldbuilding_messages (run_id, role, content) VALUES (?, 'system', ?)").bind(runId, `用户明确授权图书管理员 Agent 将 ${candidates.length} 个条目写入正式百科。`)]);
      return Response.json({ run: await readRun(runId), committed: candidates.length });
    }
    return Response.json({ error: "未知操作" }, { status: 400 });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "世界构建操作失败" }, { status: 500 }); }
}
