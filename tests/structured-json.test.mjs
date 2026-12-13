import assert from "node:assert/strict";
import test from "node:test";
import { extractJsonObject } from "../app/api/ai/structuredJson.ts";

const OPEN = "<CHAPTER_MEMORY_JSON>";
const CLOSE = "</CHAPTER_MEMORY_JSON>";

test("extracts tagged settlement JSON", () => {
  const raw = `${OPEN}\n{"memory":{"summary":"ok"}}\n${CLOSE}`;
  assert.deepEqual(JSON.parse(extractJsonObject(raw, OPEN, CLOSE)), { memory: { summary: "ok" } });
});

test("accepts bare JSON when the model omits protocol tags", () => {
  const raw = '{"memory":{"summary":"contains {braces} and \\\"quotes\\\""},"stageSummary":{},"novelSummary":{}}';
  assert.equal(JSON.parse(extractJsonObject(raw, OPEN, CLOSE)).memory.summary, 'contains {braces} and "quotes"');
});

test("accepts a Markdown JSON code block", () => {
  const raw = '```json\n{"memory":{"summary":"ok"}}\n```';
  assert.equal(JSON.parse(extractJsonObject(raw, OPEN, CLOSE)).memory.summary, "ok");
});

test("reports truncated JSON distinctly", () => {
  assert.throws(() => extractJsonObject('{"memory":{"summary":"cut off"}', OPEN, CLOSE), /不完整/);
});
