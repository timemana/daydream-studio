import { env } from "cloudflare:workers";
import { extractJsonObject } from "../structuredJson";
import { librarianParameters, librarianResponse, readLibrarianCompletion, type LibrarianSettings } from "../librarianCompletion";

type Provider = { baseUrl: string; apiKey: string; defaultModel: string; librarianModel: string };
type Agent = LibrarianSettings;
const OPEN = "<CHAPTER_MEMORY_JSON>";
const CLOSE = "</CHAPTER_MEMORY_JSON>";

function completionUrl(baseUrl: string) {
  const clean = baseUrl.replace(/\/+$/, "");
  return /\/chat\/completions$/i.test(clean) ? clean : `${clean}/chat/completions`;
}

function strings(value: unknown, limit = 100) {
  return (Array.isArray(value) ? value : []).slice(0, limit).map((item) => String(item).trim()).filter(Boolean);
}

const THREAD_STATUSES = new Set(["planned", "seeded", "reinforced", "payoff_due", "resolved"]);

function threadUpdates(value: unknown) {
  return (Array.isArray(value) ? value : []).slice(0, 40).map((item) => {
    if (!item || typeof item !== "object") return null;
    const update = item as Record<string, unknown>;
    const requestedAction = String(update.action ?? "advance");
    const action = requestedAction === "create" ? "create" as const : "advance" as const;
    const rawId = Number(update.threadId);
    const status = THREAD_STATUSES.has(String(update.status)) ? String(update.status) : action === "create" ? "seeded" : "reinforced";
    const title = String(update.title ?? "").trim().slice(0, 200);
    if (action === "advance" && !Number.isFinite(rawId)) return null;
    if (action === "create" && !title) return null;
    return {
      action,
      threadId: action === "advance" ? rawId : null,
      title,
      hiddenTruth: String(update.hiddenTruth ?? "").trim().slice(0, 4000),
      status,
      payoffWindow: String(update.payoffWindow ?? "").trim().slice(0, 200),
      note: String(update.note ?? "").trim().slice(0, 2000),
    };
  }).filter((item) => item !== null);
}

function parseDraft(raw: string, chapterId: number, chapterNumber: number) {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(extractJsonObject(raw, OPEN, CLOSE)) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`图书管理员返回了无法解析的 JSON：${error.message}`);
    throw error;
  }
  const memoryValue = value.memory && typeof value.memory === "object" ? value.memory as Record<string, unknown> : {};
  const events = (Array.isArray(memoryValue.events) ? memoryValue.events : []).slice(0, 40).map((item) => {
    const event = item && typeof item === "object" ? item as Record<string, unknown> : {};
    return {
      actors: strings(event.actors, 12), action: String(event.action ?? "").trim().slice(0, 500),
      object: String(event.object ?? "").trim().slice(0, 500), result: String(event.result ?? "").trim().slice(0, 1000),
      location: String(event.location ?? "").trim().slice(0, 200), importance: event.importance === "high" ? "high" : event.importance === "low" ? "low" : "medium",
      evidence: String(event.evidence ?? "").trim().slice(0, 800),
    };
  }).filter((event) => event.action);
  const stageValue = value.stageSummary && typeof value.stageSummary === "object" ? value.stageSummary as Record<string, unknown> : {};
  const novelValue = value.novelSummary && typeof value.novelSummary === "object" ? value.novelSummary as Record<string, unknown> : {};
  const stageIndex = Math.floor((chapterNumber - 1) / 10) + 1;
  const draft = {
    chapterId, chapterNumber,
    memory: {
      summary: String(memoryValue.summary ?? "").trim().slice(0, 12000), events,
      entities: strings(memoryValue.entities), stateChanges: strings(memoryValue.stateChanges),
      knowledgeChanges: strings(memoryValue.knowledgeChanges), threadUpdates: threadUpdates(memoryValue.threadUpdates),
      unresolved: strings(memoryValue.unresolved), keywords: strings(memoryValue.keywords),
    },
    stageSummary: {
      groupKey: `stage-${stageIndex}`, title: String(stageValue.title ?? `第 ${stageIndex} 剧情阶段`).trim().slice(0, 120),
      startChapter: (stageIndex - 1) * 10 + 1, endChapter: chapterNumber,
      summary: String(stageValue.summary ?? "").trim().slice(0, 24000), entities: strings(stageValue.entities), keywords: strings(stageValue.keywords),
    },
    novelSummary: { summary: String(novelValue.summary ?? "").trim().slice(0, 30000), entities: strings(novelValue.entities), keywords: strings(novelValue.keywords) },
  };
  if (!draft.memory.summary || !draft.stageSummary.summary || !draft.novelSummary.summary) throw new Error("章节记忆或分级摘要不完整，请重试");
  return draft;
}

export async function POST(request: Request) {
  const started = Date.now();
  let logId = 0; let raw = "";
  try {
    const input = await request.json() as Record<string, unknown>;
    const chapterId = Number(input.chapterId); const projectId = Number(input.projectId);
    const title = String(input.title ?? "未命名章节").slice(0, 120);
    const body = String(input.body ?? "").slice(0, 240000);
    if (!Number.isFinite(chapterId) || !Number.isFinite(projectId) || !body.trim()) return Response.json({ error: "章节正文不能为空" }, { status: 400 });
    const [provider, agent, project, chapter, codex, threads, memories, summaries] = await Promise.all([
      env.DB.prepare("SELECT base_url AS baseUrl, api_key AS apiKey, default_model AS defaultModel, librarian_model AS librarianModel FROM provider_settings WHERE id = 1").first<Provider>(),
      env.DB.prepare("SELECT system_prompt AS systemPrompt, temperature, reasoning_effort AS reasoningEffort, max_output_tokens AS maxOutputTokens, stream FROM agent_settings WHERE agent_key = 'librarian'").first<Agent>(),
      env.DB.prepare("SELECT id, title, genre, premise FROM projects WHERE id = ?").bind(projectId).first(),
      env.DB.prepare("SELECT id, chapter_number AS chapterNumber, status FROM chapters WHERE id = ? AND project_id = ?").bind(chapterId, projectId).first<{ id: number; chapterNumber: number; status: string }>(),
      env.DB.prepare("SELECT category, name, summary, facts_json AS factsJson, source FROM codex_entries WHERE project_id = ? ORDER BY category, name LIMIT 120").bind(projectId).all(),
      env.DB.prepare("SELECT id, title, hidden_truth AS hiddenTruth, status, last_advanced_chapter AS lastAdvancedChapter, payoff_window AS payoffWindow FROM plot_threads WHERE project_id = ? ORDER BY id LIMIT 120").bind(projectId).all(),
      env.DB.prepare("SELECT chapter_number AS chapterNumber, summary, events_json AS eventsJson, entities_json AS entitiesJson, keywords_json AS keywordsJson FROM chapter_memories WHERE project_id = ? ORDER BY chapter_number").bind(projectId).all(),
      env.DB.prepare("SELECT level, group_key AS groupKey, title, start_chapter AS startChapter, end_chapter AS endChapter, summary, entities_json AS entitiesJson, keywords_json AS keywordsJson FROM story_summaries WHERE project_id = ? ORDER BY level, start_chapter").bind(projectId).all(),
    ]);
    if (!project || !chapter) throw new Error("找不到当前小说或章节");
    const settlementLabel = `结算第 ${chapter.chapterNumber} 章《${title}》`;
    const expectedChapterContext = JSON.stringify({ chapterId, chapterNumber: chapter.chapterNumber, title, body });
    const failedCalls = await env.DB.prepare(`SELECT id, api_input_json AS apiInputJson, output_text AS outputText
      FROM ai_call_logs WHERE project_id = ? AND agent_key = 'librarian' AND status = 'error' AND user_input = ? AND output_text <> ''
      ORDER BY id DESC LIMIT 5`).bind(projectId, settlementLabel).all<{ id: number; apiInputJson: string; outputText: string }>();
    for (const failed of failedCalls.results) {
      try {
        const previousPayload = JSON.parse(failed.apiInputJson) as { messages?: { content?: string }[] };
        if (!previousPayload.messages?.some((message) => String(message.content ?? "").includes(expectedChapterContext))) continue;
        const recovered = parseDraft(failed.outputText, chapterId, chapter.chapterNumber);
        await env.DB.prepare("UPDATE ai_call_logs SET status = 'success', parsed_output_json = ?, error_message = '' WHERE id = ?")
          .bind(JSON.stringify(recovered, null, 2), failed.id).run();
        return Response.json({ draft: recovered, logId: failed.id, recovered: true });
      } catch { /* Try another failed result or make a fresh model call. */ }
    }
    if (!provider?.baseUrl || !agent) throw new Error("图书管理员或模型连接尚未正确配置");
    if (!provider.apiKey && !/localhost|127\.0\.0\.1/i.test(provider.baseUrl)) throw new Error("请先保存 API Key");
    const model = provider.librarianModel || provider.defaultModel;
    if (!model) throw new Error("请先为图书管理员配置模型");
    const stageIndex = Math.floor((chapter.chapterNumber - 1) / 10) + 1;
    const stageStart = (stageIndex - 1) * 10 + 1; const stageEnd = stageStart + 9;
    const stageMemories = memories.results.filter((item) => Number((item as Record<string, unknown>).chapterNumber) >= stageStart && Number((item as Record<string, unknown>).chapterNumber) <= stageEnd);
    const protocol = `你现在执行正史结算。只提取正文中确实发生、明确确认或明确变化的内容，不得把猜测、比喻、计划和隐藏真相写成已发生事实。摘要必须回答谁做了什么、造成什么结果。事件 evidence 使用简短原文证据。剧情阶段每 10 章一组；阶段摘要和全书摘要都必须返回包含既有内容与本章变化的完整累计版本。\n\n线索更新规则：只有正文提供明确证据时才输出 threadUpdates。推进已有线索使用 action=advance，并填写伏笔台账中的 threadId、推进后的 status、payoffWindow（无需改变则留空）和 note；不得修改已有线索的标题或隐藏真相。正文确实埋下了台账中不存在、值得跨章节追踪的新核心线索时才使用 action=create，并填写 title、hiddenTruth、status、payoffWindow 和 note。status 只能是 planned、seeded、reinforced、payoff_due、resolved。\n\n严格输出且不要使用 Markdown 代码块：\n${OPEN}\n{"memory":{"summary":"150—300字章节摘要","events":[{"actors":["人物"],"action":"做了什么","object":"对象","result":"结果","location":"地点","importance":"high|medium|low","evidence":"原文证据"}],"entities":[],"stateChanges":[],"knowledgeChanges":[],"threadUpdates":[{"action":"advance|create","threadId":1,"title":"仅 create 填写","hiddenTruth":"仅 create 填写","status":"seeded|reinforced|payoff_due|resolved","payoffWindow":"回收窗口或空字符串","note":"正文如何推进或埋下这条线索"}],"unresolved":[],"keywords":[]},"stageSummary":{"title":"阶段标题","summary":"本阶段完整累计摘要","entities":[],"keywords":[]},"novelSummary":{"summary":"全书完整累计摘要","entities":[],"keywords":[]}}\n${CLOSE}`;
    const context = [
      `【作品】\n${JSON.stringify(project)}`, `【待结算章节】\n${JSON.stringify({ chapterId, chapterNumber: chapter.chapterNumber, title, body })}`,
      `【本阶段范围】\n第 ${stageStart}—${stageEnd} 章`, `【本阶段已有章节记忆】\n${JSON.stringify(stageMemories)}`,
      `【已有分级摘要】\n${JSON.stringify(summaries.results)}`, `【世界百科】\n${JSON.stringify(codex.results)}`,
      `【伏笔台账：仅用于识别推进，不得擅自揭晓】\n${JSON.stringify(threads.results)}`,
    ].join("\n\n");
    const payload: Record<string, unknown> = { model, messages: [{ role: "system", content: `${agent.systemPrompt}\n\n${protocol}` }, { role: "system", content: context }, { role: "user", content: `为第 ${chapter.chapterNumber} 章《${title}》生成可审核的正史记忆结算。` }], ...librarianParameters(agent) };
    if (agent.reasoningEffort && agent.reasoningEffort !== "off") payload.reasoning_effort = agent.reasoningEffort;
    logId = (await env.DB.prepare("INSERT INTO ai_call_logs (project_id, agent_key, status, model, user_input, api_input_json) VALUES (?, 'librarian', 'running', ?, ?, ?) RETURNING id").bind(projectId, model, settlementLabel, JSON.stringify(payload, null, 2)).first<{ id: number }>())?.id ?? 0;
    return await librarianResponse(request, async (onDelta, signal) => {
      try {
        const call = (value: Record<string, unknown>) => fetch(completionUrl(provider.baseUrl), { method: "POST", headers: { "content-type": "application/json", ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}) }, body: JSON.stringify(value), signal });
        let response = await call(payload); let usedPayload = payload;
        if (!response.ok && response.status === 400 && "reasoning_effort" in payload) { usedPayload = { ...payload }; delete usedPayload.reasoning_effort; response = await call(usedPayload); }
        if (!response.ok) throw new Error(`模型服务返回 ${response.status}：${(await response.text()).slice(0, 1200)}`);
        raw = await readLibrarianCompletion(response, Boolean(usedPayload.stream), (delta) => { raw += delta; onDelta(delta); }, signal);
        signal.throwIfAborted();
        const draft = parseDraft(raw, chapterId, chapter.chapterNumber);
        if (logId) await env.DB.prepare("UPDATE ai_call_logs SET status = 'success', api_input_json = ?, output_text = ?, parsed_output_json = ?, duration_ms = ? WHERE id = ?").bind(JSON.stringify(usedPayload, null, 2), raw, JSON.stringify(draft, null, 2), Date.now() - started, logId).run();
        return { draft, logId };
      } catch (error) {
        const message = error instanceof Error ? error.message : "记忆结算失败";
        if (logId) await env.DB.prepare("UPDATE ai_call_logs SET status = 'error', output_text = ?, error_message = ?, duration_ms = ? WHERE id = ?").bind(raw, message, Date.now() - started, logId).run().catch(() => undefined);
        throw error;
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "记忆结算失败";
    if (logId) await env.DB.prepare("UPDATE ai_call_logs SET status = 'error', output_text = ?, error_message = ?, duration_ms = ? WHERE id = ?").bind(raw, message, Date.now() - started, logId).run().catch(() => undefined);
    return Response.json({ error: message }, { status: 500 });
  }
}
