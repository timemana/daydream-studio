import { readResponseLines } from "../../aiStream";

export type LibrarianSettings = {
  systemPrompt: string; temperature: number; reasoningEffort: string;
  maxOutputTokens: number; stream: number | boolean;
};

export function librarianParameters(agent: LibrarianSettings) {
  return { temperature: Number(agent.temperature), max_tokens: Number(agent.maxOutputTokens), stream: Boolean(agent.stream) };
}

export async function readLibrarianCompletion(response: Response, streaming: boolean, onDelta: (text: string) => void, signal?: AbortSignal) {
  if (!streaming || response.headers.get("content-type")?.includes("application/json")) {
    const result = await response.json() as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
    const content = result.choices?.[0]?.message?.content;
    if (!content) throw new Error(result.error?.message || "图书管理员没有返回内容");
    return content;
  }
  if (!response.body) throw new Error("模型服务没有返回响应流");
  let raw = "";
  let data: string[] = [];
  let finished = false;
  const processEvent = () => {
    if (!data.length) return false;
    const text = data.join("\n"); data = [];
    if (text.trim() === "[DONE]") { finished = true; return true; }
    const event = JSON.parse(text) as { choices?: { delta?: { content?: string }; finish_reason?: string | null }[]; error?: { message?: string } };
    if (event.error) throw new Error(event.error.message || "模型服务流式响应失败");
    const choice = event.choices?.[0];
    const delta = choice?.delta?.content;
    if (typeof delta === "string" && delta) { raw += delta; onDelta(delta); }
    if (choice?.finish_reason) finished = true;
    return false;
  };
  for await (const line of readResponseLines(response.body, signal)) {
    if (!line) { if (processEvent()) break; }
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  processEvent();
  if (!finished) throw new Error("模型服务响应中断，尚未生成完整结果");
  if (!raw) throw new Error("图书管理员没有返回内容");
  return raw;
}

// Existing JSON callers remain supported; updated clients opt into progress events.
export async function librarianResponse<T>(request: Request, work: (onDelta: (text: string) => void, signal: AbortSignal) => Promise<T>) {
  if (!request.headers.get("accept")?.includes("application/x-ndjson")) {
    return Response.json(await work(() => undefined, request.signal));
  }
  const abort = new AbortController();
  const onAbort = () => abort.abort(request.signal.reason);
  if (request.signal.aborted) onAbort();
  else request.signal.addEventListener("abort", onAbort, { once: true });
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        abort.signal.throwIfAborted();
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      try {
        const result = await work((text) => send({ type: "delta", text }), abort.signal);
        send({ type: "done", ...result });
      } catch (error) {
        if (!abort.signal.aborted) send({ type: "error", error: error instanceof Error ? error.message : "图书管理员请求失败" });
      } finally {
        request.signal.removeEventListener("abort", onAbort);
        if (!abort.signal.aborted) controller.close();
        else { try { controller.error(abort.signal.reason); } catch { /* Already cancelled. */ } }
      }
    },
    cancel(reason) { abort.abort(reason); },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
