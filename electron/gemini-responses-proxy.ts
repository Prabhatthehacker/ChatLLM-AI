import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";

export type ResponsesRequest = {
  model?: string;
  instructions?: string;
  input?: string | Array<Record<string, unknown>>;
  tools?: Array<Record<string, unknown>>;
  tool_choice?: unknown;
  temperature?: number;
  max_output_tokens?: number;
};

type ChatMessage = Record<string, unknown>;

type ChatCompletionRequest = {
  model: string;
  messages: ChatMessage[];
  stream: true;
  temperature?: number;
  max_tokens?: number;
  tools?: Array<Record<string, unknown>>;
  tool_choice?: unknown;
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function contentToChat(value: unknown): string | Array<Record<string, unknown>> {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  const parts: Array<Record<string, unknown>> = [];
  for (const entry of value) {
    const part = asRecord(entry);
    if ((part.type === "input_text" || part.type === "output_text" || part.type === "text") && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text });
    } else if (part.type === "input_image" && typeof part.image_url === "string") {
      parts.push({ type: "image_url", image_url: { url: part.image_url } });
    } else if (part.type === "input_image" && typeof part.url === "string") {
      parts.push({ type: "image_url", image_url: { url: part.url } });
    }
  }
  return parts.length ? parts : "";
}

function resultToString(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((part) => {
      const item = asRecord(part);
      return typeof item.text === "string" ? item.text : JSON.stringify(part);
    }).join("\n");
  }
  return value == null ? "" : JSON.stringify(value);
}

/** Convert the Responses input/tool surface used by Codex into Gemini's OpenAI-compatible Chat Completions shape. */
export function responsesToChatCompletion(request: ResponsesRequest, model: string): ChatCompletionRequest {
  const messages: ChatMessage[] = [];
  if (typeof request.instructions === "string" && request.instructions.trim()) {
    messages.push({ role: "system", content: request.instructions });
  }

  const input = typeof request.input === "string" ? [{ type: "message", role: "user", content: request.input }] : request.input ?? [];
  for (const raw of input) {
    const item = asRecord(raw);
    if (item.type === "message") {
      const role = typeof item.role === "string" && ["system", "developer", "user", "assistant"].includes(item.role)
        ? item.role : "user";
      const content = contentToChat(item.content);
      messages.push({ role, content });
    } else if (item.type === "function_call") {
      const callId = typeof item.call_id === "string" ? item.call_id : typeof item.id === "string" ? item.id : "call_unknown";
      const args = typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {});
      messages.push({
        role: "assistant",
        content: null,
        tool_calls: [{ id: callId, type: "function", function: { name: String(item.name ?? "unknown"), arguments: args } }],
      });
    } else if (item.type === "function_call_output") {
      const callId = typeof item.call_id === "string" ? item.call_id : "call_unknown";
      messages.push({ role: "tool", tool_call_id: callId, content: resultToString(item.output) });
    }
  }

  if (!messages.length) messages.push({ role: "user", content: "" });
  const body: ChatCompletionRequest = { model, messages, stream: true };
  if (typeof request.temperature === "number" && Number.isFinite(request.temperature)) body.temperature = request.temperature;
  if (typeof request.max_output_tokens === "number" && Number.isFinite(request.max_output_tokens)) body.max_tokens = Math.max(1, Math.floor(request.max_output_tokens));

  const tools = (request.tools ?? []).flatMap((raw) => {
    const tool = asRecord(raw);
    if (tool.type !== "function" || typeof tool.name !== "string") return [];
    const fn: Record<string, unknown> = { name: tool.name };
    if (typeof tool.description === "string") fn.description = tool.description;
    if (tool.parameters && typeof tool.parameters === "object") fn.parameters = tool.parameters;
    return [{ type: "function", function: fn }];
  });
  if (tools.length) body.tools = tools;
  const toolChoice = request.tool_choice;
  if (toolChoice === "auto" || toolChoice === "none" || toolChoice === "required") {
    body.tool_choice = toolChoice;
  } else if (toolChoice != null) {
    const forcedFunction = asRecord(toolChoice);
    if (forcedFunction.type !== "function" || typeof forcedFunction.name !== "string" || !forcedFunction.name.trim()) {
      throw new Error("Unsupported Codex tool_choice value; expected auto, none, required, or a named function.");
    }
    body.tool_choice = { type: "function", function: { name: forcedFunction.name } };
  }
  return body;
}

export type GeminiResponsesProxyOptions = {
  getApiKey: () => Promise<string>;
  getBaseUrl: () => string;
  getModel: () => string;
  localToken: string;
  fetchImpl?: typeof fetch;
};

export type RunningProxy = { baseUrl: string; close: () => Promise<void> };

type ToolCallAccumulator = { id: string; name: string; arguments: string };

function tokenMatches(actual: string | undefined, expected: string): boolean {
  if (!actual) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > 16 * 1024 * 1024) throw new Error("Codex request exceeded the local proxy size limit.");
    chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendEvent(response: ServerResponse, event: Record<string, unknown>): void {
  response.write(`event: ${String(event.type ?? "message")}\ndata: ${JSON.stringify(event)}\n\n`);
}

function toUsage(value: unknown): Record<string, number> {
  const usage = asRecord(value);
  return {
    input_tokens: Number(usage.prompt_tokens ?? usage.input_tokens ?? 0),
    output_tokens: Number(usage.completion_tokens ?? usage.output_tokens ?? 0),
    total_tokens: Number(usage.total_tokens ?? 0),
  };
}

async function streamChatResponse(response: ServerResponse, upstream: Response, responseId: string, model: string): Promise<void> {
  if (!upstream.body) throw new Error("Gemini returned an empty response stream.");
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let text = "";
  let usage: Record<string, number> = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  const calls = new Map<number, ToolCallAccumulator>();
  const messageId = `msg_${responseId.slice(5)}`;
  let messageStarted = false;

  const ensureMessage = () => {
    if (messageStarted) return;
    messageStarted = true;
    sendEvent(response, {
      type: "response.output_item.added", output_index: 0,
      item: { id: messageId, type: "message", role: "assistant", status: "in_progress", content: [] },
    });
    sendEvent(response, {
      type: "response.content_part.added", item_id: messageId, output_index: 0, content_index: 0,
      part: { type: "output_text", text: "" },
    });
  };

  const processData = (data: string) => {
    if (!data || data === "[DONE]") return;
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    if (parsed.usage) usage = toUsage(parsed.usage);
    const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
    const choice = asRecord(choices[0]);
    const delta = asRecord(choice.delta);
    if (typeof delta.content === "string" && delta.content.length) {
      ensureMessage();
      text += delta.content;
      sendEvent(response, {
        type: "response.output_text.delta", item_id: messageId, output_index: 0, content_index: 0, delta: delta.content,
      });
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const raw of delta.tool_calls) {
        const call = asRecord(raw);
        const index = Number.isInteger(call.index) ? Number(call.index) : 0;
        const fn = asRecord(call.function);
        const entry = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (typeof call.id === "string") entry.id = call.id;
        if (typeof fn.name === "string") entry.name += fn.name;
        if (typeof fn.arguments === "string") entry.arguments += fn.arguments;
        calls.set(index, entry);
      }
    }
  };

  sendEvent(response, {
    type: "response.created",
    response: { id: responseId, object: "response", created_at: Math.floor(Date.now() / 1000), status: "in_progress", model, output: [] },
  });

  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.startsWith("data:")) processData(line.slice(5).trim());
      if (done) break;
    }
    if (pending.startsWith("data:")) processData(pending.slice(5).trim());
  } finally {
    reader.releaseLock();
  }

  const output: Record<string, unknown>[] = [];
  let nextIndex = 0;
  if (messageStarted) {
    sendEvent(response, { type: "response.output_text.done", item_id: messageId, output_index: 0, content_index: 0, text });
    const message = { id: messageId, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
    sendEvent(response, { type: "response.content_part.done", item_id: messageId, output_index: 0, content_index: 0, part: message.content[0] });
    sendEvent(response, { type: "response.output_item.done", output_index: 0, item: message });
    output.push(message);
    nextIndex = 1;
  }

  for (const [index, call] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
    const itemId = call.id || `fc_${responseId.slice(5)}_${index}`;
    const item = { id: itemId, type: "function_call", status: "completed", call_id: itemId, name: call.name, arguments: call.arguments };
    sendEvent(response, { type: "response.output_item.added", output_index: nextIndex, item: { ...item, status: "in_progress", arguments: "" } });
    if (call.arguments) sendEvent(response, { type: "response.function_call_arguments.delta", item_id: itemId, output_index: nextIndex, delta: call.arguments });
    sendEvent(response, { type: "response.function_call_arguments.done", item_id: itemId, output_index: nextIndex, arguments: call.arguments });
    sendEvent(response, { type: "response.output_item.done", output_index: nextIndex, item });
    output.push(item);
    nextIndex += 1;
  }

  sendEvent(response, {
    type: "response.completed",
    response: { id: responseId, object: "response", created_at: Math.floor(Date.now() / 1000), status: "completed", model, output, usage },
  });
  response.write("data: [DONE]\n\n");
}

async function handleRequest(request: IncomingMessage, response: ServerResponse, options: GeminiResponsesProxyOptions): Promise<void> {
  if (request.method !== "POST" || request.url !== "/v1/responses") {
    response.writeHead(404).end("Not found");
    return;
  }
  if (!tokenMatches(request.headers.authorization, options.localToken)) {
    response.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "Unauthorized local Dev AI proxy request." } }));
    return;
  }

  const clientAbort = new AbortController();
  const abortIfDisconnected = () => { if (!response.writableEnded) clientAbort.abort(); };
  request.once("aborted", abortIfDisconnected);
  response.once("close", abortIfDisconnected);
  let headersSent = false;
  try {
    const key = await options.getApiKey();
    if (!key) throw new Error("Add your Gemini API key in Settings before using Dev AI.");
    const requestBody = asRecord(await readJsonBody(request)) as ResponsesRequest;
    const model = options.getModel();
    const baseUrl = options.getBaseUrl().trim().replace(/\/+$/, "");
    if (!/^https:\/\//i.test(baseUrl)) throw new Error("Gemini endpoint must use HTTPS.");
    const chatBody = responsesToChatCompletion(requestBody, model);
    const upstream = await (options.fetchImpl ?? fetch)(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(chatBody),
      signal: AbortSignal.any([clientAbort.signal, AbortSignal.timeout(180_000)]),
    });
    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 1000).replaceAll(key, "[redacted]");
      throw new Error(`Gemini provider error ${upstream.status}: ${detail}`);
    }
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    headersSent = true;
    await streamChatResponse(response, upstream, `resp_${crypto.randomUUID().replaceAll("-", "")}`, model);
    response.end();
  } catch (error) {
    if (clientAbort.signal.aborted || response.destroyed || !response.writable) return;
    const message = error instanceof Error ? error.message : "Gemini request failed.";
    if (headersSent) {
      sendEvent(response, { type: "response.failed", response: { status: "failed", error: { message } } });
      response.end();
    } else {
      response.writeHead(502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message } }));
    }
  }
}

export async function startGeminiResponsesProxy(options: GeminiResponsesProxyOptions): Promise<RunningProxy> {
  const server: Server = createServer((request, response) => { void handleRequest(request, response, options); });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not bind the local Dev AI proxy.");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}
