import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import test from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";
import ts from "typescript";

// Load the real handlers with an isolated D1 binding and a local model stub.
async function loadApplication(db, fetch) {
  const context = createContext({ Request, Response, ReadableStream, TextEncoder, TextDecoder, AbortController, URL, fetch });
  const modules = new Map();
  async function load(path) {
    if (modules.has(path)) return modules.get(path);
    if (path === "cloudflare:workers") {
      const module = new SyntheticModule(["env"], function () { this.setExport("env", { DB: db }); }, { context });
      modules.set(path, module);
      return module;
    }
    const source = await readFile(path, "utf8");
    const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
    const module = new SourceTextModule(outputText, { context, identifier: path });
    modules.set(path, module);
    await module.link((specifier) => load(specifier === "cloudflare:workers" ? specifier : resolve(dirname(path), `${specifier}.ts`)));
    return module;
  }
  return async (path) => {
    const module = await load(resolve(path));
    if (module.status !== "evaluated") await module.evaluate();
    return module.namespace;
  };
}

function database(stream) {
  const writes = [];
  return {
    writes,
    prepare(sql) {
      const statement = {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("FROM provider_settings")) return { baseUrl: "http://localhost/v1", apiKey: "", defaultModel: "test-model", librarianModel: "" };
          if (sql.includes("FROM agent_settings")) return { systemPrompt: "test", temperature: 1.3, reasoningEffort: "medium", maxOutputTokens: 5000, ...(sql.includes(", stream FROM") ? { stream } : {}) };
          if (sql.includes("FROM worldbuilding_runs")) return { id: 2, projectId: 1, goal: "测试", briefJson: "{}", decisionsJson: "[]", questionsJson: "[]", stepCount: 0 };
          if (sql.includes("FROM projects")) return { id: 1, title: "测试" };
          if (sql.includes("FROM chapters")) return { id: 8, chapterNumber: 6, status: "draft" };
          if (sql.includes("INSERT INTO ai_call_logs")) { writes.push(statement); return { id: 91 }; }
          return null;
        },
        async all() {
          if (sql.includes("PRAGMA table_info")) return { results: ["operation", "target_entry_id", "impact"].map((name) => ({ name })) };
          return { results: [] };
        },
        async run() { writes.push(statement); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
    async batch(statements) { writes.push(...statements); return []; },
  };
}

const fixtures = {
  worldbuilding: '<WORLD_AGENT_JSON>{"status":"completed","phase":"完成","message":"逐段生成的回答","questions":[],"decisions":[],"plan":[],"drafts":[]}</WORLD_AGENT_JSON>',
  settlement: '<CHAPTER_MEMORY_JSON>{"memory":{"summary":"逐段生成的摘要","events":[],"threadUpdates":[]},"stageSummary":{"summary":"阶段摘要"},"novelSummary":{"summary":"全书摘要"}}</CHAPTER_MEMORY_JSON>',
};

function ssePart(text) { return `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\r\n\r\n`; }
const sseDone = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n';

function streamingResponse(raw) {
  const bytes = new TextEncoder().encode(ssePart(raw.slice(0, 100)) + ssePart(raw.slice(100)) + sseDone);
  let index = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (index === bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(index, ++index)); // Deliberately split UTF-8 characters and SSE frames.
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

function requestFor(flow, accept = "application/x-ndjson") {
  return new Request(`http://localhost/api/${flow}`, {
    method: "POST", headers: { "content-type": "application/json", accept },
    body: JSON.stringify(flow === "worldbuilding" ? { action: "step", runId: 2, message: "继续" } : { projectId: 1, chapterId: 8, title: "第六章", body: "正文" }),
  });
}

const routeFor = (flow) => flow === "worldbuilding" ? "app/api/worldbuilding/route.ts" : "app/api/ai/settlement/route.ts";

for (const flow of ["worldbuilding", "settlement"]) {
  for (const stream of [0, 1]) {
    test(`${flow}: saved temperature and stream=${stream} reach the model and log`, async () => {
      const db = database(stream);
      const calls = [];
      const load = await loadApplication(db, async (_url, init) => {
        calls.push(JSON.parse(init.body));
        return stream ? streamingResponse(fixtures[flow]) : Response.json({ choices: [{ message: { content: fixtures[flow] } }] });
      });
      const route = await load(routeFor(flow));
      const { readAgentResponse, partialJsonString } = await load("app/aiStream.ts");
      const previews = [];
      const result = await readAgentResponse(await route.POST(requestFor(flow)), (raw) => previews.push(partialJsonString(raw, flow === "worldbuilding" ? "message" : "summary")));
      assert.ok(flow === "worldbuilding" ? result.run : result.draft);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].temperature, 1.3);
      assert.equal(calls[0].stream, Boolean(stream));
      assert.equal(calls[0].max_tokens, 5000);
      const success = db.writes.find((write) => write.sql.includes("ai_call_logs SET status = 'success'"));
      assert.ok(success);
      assert.equal(JSON.parse(success.args[0]).stream, Boolean(stream));
      assert.equal(success.args[1], fixtures[flow]);
      if (stream) assert.ok(previews.some((preview) => preview.includes("逐段生成")));
      else assert.equal(previews.length, 0);
    });
  }
}

test("streaming progress reaches the client before the model completes", { timeout: 5000 }, async () => {
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  let previewSeen;
  const preview = new Promise((resolve) => { previewSeen = resolve; });
  const db = database(1);
  const raw = fixtures.worldbuilding;
  const split = raw.indexOf("逐段生成") + "逐段生成".length;
  const load = await loadApplication(db, async () => new Response(new ReadableStream({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(ssePart(raw.slice(0, split))));
      await gate;
      controller.enqueue(new TextEncoder().encode(ssePart(raw.slice(split)) + sseDone));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } }));
  try {
    const route = await load(routeFor("worldbuilding"));
    const { readAgentResponse } = await load("app/aiStream.ts");
    const completed = readAgentResponse(await route.POST(requestFor("worldbuilding")), () => previewSeen());
    await preview;
    assert.ok(!db.writes.some((write) => write.sql.includes("UPDATE worldbuilding_runs")), "incomplete JSON must not update tasks or drafts");
    finish();
    assert.ok((await completed).run);
  } finally { finish(); }
});

test("an interrupted SSE stream reports an error and preserves partial output in the log", async () => {
  const db = database(1);
  const partial = fixtures.settlement.slice(0, 60);
  const load = await loadApplication(db, async () => new Response(ssePart(partial), { headers: { "content-type": "text/event-stream" } }));
  const route = await load(routeFor("settlement"));
  const { readAgentResponse } = await load("app/aiStream.ts");
  const response = await route.POST(requestFor("settlement"));
  await assert.rejects(() => readAgentResponse(response), /中断/);
  const failure = db.writes.find((write) => write.sql.includes("ai_call_logs SET status = 'error'"));
  assert.equal(failure.args[0], partial);
  assert.ok(!db.writes.some((write) => write.sql.includes("INSERT INTO chapter_memories")));
});

test("a streaming model can still serve legacy JSON callers", async () => {
  const load = await loadApplication(database(1), async () => streamingResponse(fixtures.settlement));
  const route = await load(routeFor("settlement"));
  const response = await route.POST(requestFor("settlement", "application/json"));
  assert.match(response.headers.get("content-type"), /application\/json/);
  assert.equal((await response.json()).draft.memory.summary, "逐段生成的摘要");
});

test("partial JSON display decodes escapes and waits for incomplete Unicode sequences", async () => {
  const load = await loadApplication(database(0), () => { throw new Error("No model call expected"); });
  const { partialJsonString } = await load("app/aiStream.ts");
  assert.equal(partialJsonString('{"message":"第一行\\n\\"引号\\"\\u4f60', "message"), '第一行\n"引号"你');
  assert.equal(partialJsonString('{"message":"你好\\u4f', "message"), "你好");
});
