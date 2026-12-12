import assert from "node:assert/strict";
import { after, test } from "node:test";
import { startGeminiResponsesProxy, responsesToChatCompletion } from "./gemini-responses-proxy.ts";

const started: Array<{ close: () => Promise<void> }> = [];
after(async () => { await Promise.all(started.map((server) => server.close())); });

test("maps Codex Responses messages and tools to Gemini Chat Completions", () => {
  const body = responsesToChatCompletion({
    instructions: "Be a careful coding agent.",
    input: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "Inspect this project." }] },
      { type: "function_call", call_id: "call_a", name: "read_file", arguments: "{\"path\":\"src/a.ts\"}" },
      { type: "function_call_output", call_id: "call_a", output: "file contents" },
    ],
    tools: [{ type: "function", name: "read_file", description: "Read a workspace file", parameters: { type: "object", properties: { path: { type: "string" } } } }],
    tool_choice: { type: "function", name: "read_file" },
  }, "gemini-2.5-flash");

  assert.equal(body.model, "gemini-2.5-flash");
  assert.equal(body.stream, true);
  assert.deepEqual(body.messages[0], { role: "system", content: "Be a careful coding agent." });
  assert.deepEqual(body.messages[1], { role: "user", content: [{ type: "text", text: "Inspect this project." }] });
  assert.deepEqual(body.messages[2], {
    role: "assistant", content: null,
    tool_calls: [{ id: "call_a", type: "function", function: { name: "read_file", arguments: "{\"path\":\"src/a.ts\"}" } }],
  });
  assert.deepEqual(body.messages[3], { role: "tool", tool_call_id: "call_a", content: "file contents" });
  assert.deepEqual(body.tools, [{ type: "function", function: { name: "read_file", description: "Read a workspace file", parameters: { type: "object", properties: { path: { type: "string" } } } } }]);
  assert.deepEqual(body.tool_choice, { type: "function", function: { name: "read_file" } });
});

test("rejects unsupported tool-choice objects instead of silently changing Codex semantics", () => {
  assert.throws(
    () => responsesToChatCompletion({ input: "Inspect this project.", tool_choice: { type: "custom", name: "read_file" } }, "gemini-2.5-flash"),
    /Unsupported Codex tool_choice/,
  );
});

test("keeps the Gemini key in the main-process upstream request and streams Responses events", async () => {
  let upstreamUrl = "";
  let upstreamAuth = "";
  let upstreamBody: Record<string, unknown> = {};
  const server = await startGeminiResponsesProxy({
    getApiKey: async () => "gemini-test-secret",
    getBaseUrl: () => "https://generativelanguage.googleapis.com/v1beta/openai",
    getModel: () => "gemini-2.5-flash",
    localToken: "ephemeral-local-token",
    fetchImpl: async (input, init) => {
      upstreamUrl = String(input);
      upstreamAuth = new Headers(init?.headers).get("Authorization") ?? "";
      upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response([
        'data: {"choices":[{"delta":{"role":"assistant","content":"Review "}}]}',
        'data: {"choices":[{"delta":{"content":"complete."}}]}',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}',
        "data: [DONE]",
        "",
      ].join("\n\n"), { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  started.push(server);

  const response = await fetch(`${server.baseUrl}/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer ephemeral-local-token" },
    body: JSON.stringify({
      model: "ignored-by-main-process",
      instructions: "Review carefully.",
      input: [{ type: "message", role: "user", content: "Check the code." }],
    }),
  });
  const stream = await response.text();

  assert.equal(response.status, 200);
  assert.equal(upstreamUrl, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal(upstreamAuth, "Bearer gemini-test-secret");
  assert.equal(upstreamBody.model, "gemini-2.5-flash");
  assert.equal(stream.includes("response.output_text.delta"), true);
  assert.equal(stream.includes("Review "), true);
  assert.equal(stream.includes("Review complete."), true);
  assert.equal(stream.includes("response.completed"), true);
  assert.equal(stream.includes("gemini-test-secret"), false);
  assert.equal(stream.includes("ephemeral-local-token"), false);
});

test("converts streamed Gemini tool calls into Codex Responses function-call events", async () => {
  const server = await startGeminiResponsesProxy({
    getApiKey: async () => "gemini-test-secret",
    getBaseUrl: () => "https://generativelanguage.googleapis.com/v1beta/openai",
    getModel: () => "gemini-2.5-flash",
    localToken: "ephemeral-local-token",
    fetchImpl: async () => new Response([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_read_1","type":"function","function":{"name":"read_","arguments":"{\\"path\\":\\""}}]}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"file","arguments":"src/main.ts\\\"}"}}]}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
      "data: [DONE]",
      "",
    ].join("\n\n"), { headers: { "Content-Type": "text/event-stream" } }),
  });
  started.push(server);

  const response = await fetch(`${server.baseUrl}/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer ephemeral-local-token" },
    body: JSON.stringify({ input: "Read the file." }),
  });
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.equal(stream.includes("response.function_call_arguments.done"), true);
  assert.equal(stream.includes('"name":"read_file"'), true);
  assert.equal(stream.includes('"arguments":"{\\\"path\\\":\\\"src/main.ts\\\"}"'), true);
  assert.equal(stream.includes('"status":"completed"'), true);
});

test("cancels the Gemini request when the Codex client disconnects", async () => {
  let markStarted: () => void = () => {};
  let upstreamAborted = false;
  const upstreamStarted = new Promise<void>(resolve => { markStarted = resolve; });
  const server = await startGeminiResponsesProxy({
    getApiKey: async () => "gemini-test-secret",
    getBaseUrl: () => "https://generativelanguage.googleapis.com/v1beta/openai",
    getModel: () => "gemini-2.5-flash",
    localToken: "ephemeral-local-token",
    fetchImpl: async (_input, init) => {
      markStarted();
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) { upstreamAborted = true; reject(new DOMException("Aborted", "AbortError")); return; }
        signal?.addEventListener("abort", () => { upstreamAborted = true; reject(new DOMException("Aborted", "AbortError")); }, { once: true });
      });
    },
  });
  started.push(server);

  const clientAbort = new AbortController();
  const pending = fetch(`${server.baseUrl}/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer ephemeral-local-token" },
    body: JSON.stringify({ input: "Long-running request" }),
    signal: clientAbort.signal,
  });
  await upstreamStarted;
  clientAbort.abort();
  await assert.rejects(pending);
  for (let attempt = 0; attempt < 20 && !upstreamAborted; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(upstreamAborted, true);
});

test("rejects unauthenticated local requests before calling Gemini", async () => {
  let fetched = false;
  const server = await startGeminiResponsesProxy({
    getApiKey: async () => "gemini-test-secret",
    getBaseUrl: () => "https://generativelanguage.googleapis.com/v1beta/openai",
    getModel: () => "gemini-2.5-flash",
    localToken: "ephemeral-local-token",
    fetchImpl: async () => { fetched = true; return new Response("{}", { status: 200 }); },
  });
  started.push(server);
  const response = await fetch(`${server.baseUrl}/responses`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: "hello" }),
  });
  assert.equal(response.status, 401);
  assert.equal(fetched, false);
});
