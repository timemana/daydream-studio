export async function* readResponseLines(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) yield line.replace(/\r$/, "");
      if (done) break;
    }
    if (pending) yield pending.replace(/\r$/, "");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

// Accept ordinary JSON too: cached settlements and non-generation operations use it.
export async function readAgentResponse<T>(response: Response, onText?: (text: string) => void): Promise<T> {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) {
    const result = await response.json() as T & { error?: string };
    if (!response.ok || result.error) throw new Error(result.error || "图书管理员请求失败");
    return result;
  }
  if (!response.ok || !response.body) throw new Error("图书管理员没有返回响应流");
  let raw = "";
  for await (const line of readResponseLines(response.body)) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as { type: string; text?: string; error?: string } & T;
    if (event.type === "error") throw new Error(event.error || "图书管理员生成失败");
    if (event.type === "delta" && event.text) { raw += event.text; onText?.(raw); }
    if (event.type === "done") return event;
  }
  throw new Error("图书管理员响应中断，尚未生成完整结果");
}

// Read a user-facing string while its enclosing structured JSON is still arriving.
export function partialJsonString(raw: string, key: "message" | "summary") {
  const match = new RegExp(`"${key}"\\s*:\\s*"`).exec(raw);
  if (!match) return "";
  let text = "";
  for (let index = match.index + match[0].length; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '"') break;
    if (char !== "\\") { text += char; continue; }
    const escaped = raw[++index];
    if (!escaped) break;
    if (escaped === "u") {
      const hex = raw.slice(index + 1, index + 5);
      if (!/^[0-9a-f]{4}$/i.test(hex)) break;
      text += String.fromCharCode(parseInt(hex, 16));
      index += 4;
    } else {
      const escapes: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
      if (!(escaped in escapes)) break;
      text += escapes[escaped];
    }
  }
  return text;
}
