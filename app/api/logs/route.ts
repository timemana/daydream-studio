import { env } from "cloudflare:workers";

async function ensureLogTable() {
  if (!env.DB) throw new Error("本地数据库绑定不可用");
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS ai_call_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    agent_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    model TEXT NOT NULL DEFAULT '',
    user_input TEXT NOT NULL DEFAULT '',
    api_input_json TEXT NOT NULL DEFAULT '{}',
    output_text TEXT NOT NULL DEFAULT '',
    parsed_output_json TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_ai_call_logs_project_created ON ai_call_logs (project_id, created_at)").run();
}

export async function GET(request: Request) {
  try {
    await ensureLogTable();
    const url = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));
    const projectId = Number(url.searchParams.get("projectId"));
    const select = `SELECT id, agent_key AS agentKey, status, model, user_input AS userInput,
      api_input_json AS apiInputJson, output_text AS outputText, parsed_output_json AS parsedOutputJson,
      error_message AS errorMessage, duration_ms AS durationMs, created_at AS createdAt
      FROM ai_call_logs ${Number.isFinite(projectId) ? "WHERE project_id = ?" : ""} ORDER BY id DESC LIMIT ?`;
    const logs = Number.isFinite(projectId)
      ? await env.DB.prepare(select).bind(projectId, limit).all()
      : await env.DB.prepare(select).bind(limit).all();
    return Response.json({ logs: logs.results });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "读取日志失败" }, { status: 500 });
  }
}
