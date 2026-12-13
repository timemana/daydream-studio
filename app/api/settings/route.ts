import { env } from "cloudflare:workers";

type StoredSettings = {
  provider: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  ideaModel: string;
  authorModel: string;
  librarianModel: string;
};

type AgentKey = "idea" | "author" | "librarian";
type AgentSetting = { systemPrompt: string; temperature: number; reasoningEffort: string; maxOutputTokens: number; stream: boolean };

const DEFAULT_AGENTS: Record<AgentKey, AgentSetting> = {
  idea: {
    systemPrompt: "你是点子王，一位擅长长篇小说策划的创意伙伴。你的任务是与作者讨论本章可能的写法，提出多个彼此有明显差异的 idea，并说明冲突、人物变化、伏笔推进、优点与风险。你可以读取世界百科和正史，但不能擅自修改它们。不要替作者做最终决定。",
    temperature: 1, reasoningEffort: "medium", maxOutputTokens: 4096, stream: true,
  },
  author: {
    systemPrompt: "你是作者 AI，负责依据用户确认的有序 ideas、章节写作要求和编译后的正史上下文撰写小说正文。严格遵守世界硬规则、人物知识边界和 POV，不得擅自回收未选中的伏笔，不得把草稿推断写成既定事实。优先写具体场景、动作、感官和潜台词，避免解释性总结。",
    temperature: 0.8, reasoningEffort: "high", maxOutputTokens: 8192, stream: true,
  },
  librarian: {
    systemPrompt: "你是世界百科图书管理员，负责帮助用户从零搭建世界观、增加人物与设定、维护正史一致性并分析修改影响。任何新增或修改都必须先形成结构化变更草稿，标注冲突、来源和受影响章节；未经用户确认，不得写入百科。",
    temperature: 0.3, reasoningEffort: "high", maxOutputTokens: 4096, stream: true,
  },
};

async function ensureSettingsTable() {
  if (!env.DB) throw new Error("本地数据库绑定不可用");
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS provider_settings (
    id INTEGER PRIMARY KEY,
    provider TEXT NOT NULL DEFAULT 'OpenAI 兼容接口',
    base_url TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    default_model TEXT NOT NULL DEFAULT '',
    idea_model TEXT NOT NULL DEFAULT '',
    author_model TEXT NOT NULL DEFAULT '',
    librarian_model TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS agent_settings (
    agent_key TEXT PRIMARY KEY,
    system_prompt TEXT NOT NULL,
    temperature REAL NOT NULL DEFAULT 0.7,
    reasoning_effort TEXT NOT NULL DEFAULT 'medium',
    max_output_tokens INTEGER NOT NULL DEFAULT 4096,
    stream INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await env.DB.batch((Object.entries(DEFAULT_AGENTS) as [AgentKey, AgentSetting][]).map(([key, value]) => env.DB.prepare(`INSERT OR IGNORE INTO agent_settings
    (agent_key, system_prompt, temperature, reasoning_effort, max_output_tokens, stream)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(key, value.systemPrompt, value.temperature, value.reasoningEffort, value.maxOutputTokens, value.stream ? 1 : 0)));
}

async function readStoredSettings(): Promise<StoredSettings | null> {
  await ensureSettingsTable();
  return env.DB.prepare(`SELECT provider, base_url AS baseUrl, api_key AS apiKey,
    default_model AS defaultModel, idea_model AS ideaModel, author_model AS authorModel,
    librarian_model AS librarianModel FROM provider_settings WHERE id = 1`)
    .first<StoredSettings>();
}

function publicSettings(settings: StoredSettings | null) {
  const key = settings?.apiKey ?? "";
  return {
    provider: settings?.provider ?? "OpenAI 兼容接口",
    baseUrl: settings?.baseUrl ?? "",
    defaultModel: settings?.defaultModel ?? "",
    ideaModel: settings?.ideaModel ?? "",
    authorModel: settings?.authorModel ?? "",
    librarianModel: settings?.librarianModel ?? "",
    hasApiKey: Boolean(key),
    apiKeyHint: key ? `•••• ${key.slice(-4)}` : "",
  };
}

function readModelIds(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  const candidates = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  const ids = candidates.flatMap((item) => {
    if (typeof item === "string") return [item.trim()];
    if (!item || typeof item !== "object") return [];
    const value = (item as Record<string, unknown>).id ?? (item as Record<string, unknown>).name;
    return typeof value === "string" ? [value.trim()] : [];
  }).filter(Boolean);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

async function readAgentSettings(): Promise<Record<AgentKey, AgentSetting>> {
  const rows = await env.DB.prepare(`SELECT agent_key AS agentKey, system_prompt AS systemPrompt,
    temperature, reasoning_effort AS reasoningEffort, max_output_tokens AS maxOutputTokens,
    stream FROM agent_settings ORDER BY agent_key`).all<AgentSetting & { agentKey: AgentKey; stream: number | boolean }>();
  const agents = { ...DEFAULT_AGENTS };
  for (const row of rows.results) agents[row.agentKey] = { systemPrompt: row.systemPrompt, temperature: Number(row.temperature), reasoningEffort: row.reasoningEffort, maxOutputTokens: Number(row.maxOutputTokens), stream: Boolean(row.stream) };
  return agents;
}

export async function GET() {
  try {
    const settings = await readStoredSettings();
    return Response.json({ ...publicSettings(settings), agents: await readAgentSettings() });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "读取设置失败" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const input = await request.json() as Record<string, unknown>;
    const action = String(input.action ?? "save");
    const stored = await readStoredSettings();
    const provider = String(input.provider ?? stored?.provider ?? "OpenAI 兼容接口").trim().slice(0, 80);
    const baseUrl = String(input.baseUrl ?? stored?.baseUrl ?? "").trim().replace(/\/+$/, "").slice(0, 500);
    const suppliedKey = String(input.apiKey ?? "").trim();
    const apiKey = suppliedKey || stored?.apiKey || "";
    const defaultModel = String(input.defaultModel ?? stored?.defaultModel ?? "").trim().slice(0, 160);
    const ideaModel = String(input.ideaModel ?? stored?.ideaModel ?? "").trim().slice(0, 160);
    const authorModel = String(input.authorModel ?? stored?.authorModel ?? "").trim().slice(0, 160);
    const librarianModel = String(input.librarianModel ?? stored?.librarianModel ?? "").trim().slice(0, 160);

    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) return Response.json({ error: "Base URL 必须以 http:// 或 https:// 开头" }, { status: 400 });

    if (action === "test") {
      if (!baseUrl) return Response.json({ error: "请先填写 Base URL" }, { status: 400 });
      if (!apiKey && !/localhost|127\.0\.0\.1/i.test(baseUrl)) return Response.json({ error: "请先填写 API Key" }, { status: 400 });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(`${baseUrl}/models`, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {}, signal: controller.signal });
        if (!response.ok) return Response.json({ error: `服务返回 ${response.status}，请检查地址和密钥` }, { status: 400 });
        const body = await response.json().catch(() => null);
        const models = readModelIds(body);
        return Response.json({ ok: true, models, message: `连接成功 · 获取到 ${models.length} 个模型` });
      } finally { clearTimeout(timeout); }
    }

    await env.DB.prepare(`INSERT INTO provider_settings
      (id, provider, base_url, api_key, default_model, idea_model, author_model, librarian_model, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, base_url = excluded.base_url,
      api_key = excluded.api_key, default_model = excluded.default_model, idea_model = excluded.idea_model,
      author_model = excluded.author_model, librarian_model = excluded.librarian_model, updated_at = CURRENT_TIMESTAMP`)
      .bind(provider, baseUrl, apiKey, defaultModel, ideaModel, authorModel, librarianModel).run();
    const inputAgents = input.agents && typeof input.agents === "object" ? input.agents as Record<string, Record<string, unknown>> : {};
    const reasoningOptions = new Set(["off", "low", "medium", "high"]);
    await env.DB.batch((Object.keys(DEFAULT_AGENTS) as AgentKey[]).map((key) => {
      const fallback = DEFAULT_AGENTS[key];
      const value = inputAgents[key] ?? {};
      const prompt = String(value.systemPrompt ?? fallback.systemPrompt).trim().slice(0, 24000) || fallback.systemPrompt;
      const temperature = Math.min(2, Math.max(0, Number(value.temperature ?? fallback.temperature)));
      const requestedEffort = String(value.reasoningEffort ?? fallback.reasoningEffort);
      const reasoningEffort = reasoningOptions.has(requestedEffort) ? requestedEffort : fallback.reasoningEffort;
      const maxOutputTokens = Math.min(65536, Math.max(256, Math.round(Number(value.maxOutputTokens ?? fallback.maxOutputTokens))));
      const stream = value.stream !== false;
      return env.DB.prepare(`INSERT INTO agent_settings
        (agent_key, system_prompt, temperature, reasoning_effort, max_output_tokens, stream, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(agent_key) DO UPDATE SET system_prompt = excluded.system_prompt,
        temperature = excluded.temperature, reasoning_effort = excluded.reasoning_effort,
        max_output_tokens = excluded.max_output_tokens, stream = excluded.stream,
        updated_at = CURRENT_TIMESTAMP`)
        .bind(key, prompt, temperature, reasoningEffort, maxOutputTokens, stream ? 1 : 0);
    }));
    return Response.json({ ok: true, settings: { ...publicSettings({ provider, baseUrl, apiKey, defaultModel, ideaModel, authorModel, librarianModel }), agents: await readAgentSettings() } });
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "连接超时，请检查服务地址" : error instanceof Error ? error.message : "设置操作失败";
    return Response.json({ error: message }, { status: 500 });
  }
}
