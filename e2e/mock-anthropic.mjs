// A small stand-in for the Anthropic Messages API, used by unit and browser
// tests so the real SDK (request building, structured-output parsing, errors)
// runs without network access or cost. Point ANTHROPIC_BASE_URL at it.
//
// Behaviour of POST /v1/messages (topic breakdown requests):
// - finds the numbered blocks "[d<doc>:b<n>]" in the prompt and answers with
//   two topics per document (first half / second half of its blocks);
// - material containing TRIGGER_REFUSAL gets stop_reason "refusal";
// - material containing TRIGGER_500 gets an HTTP 500 error.
//
// Run standalone: PORT=3199 node e2e/mock-anthropic.mjs
import http from "node:http";

function topicPlanFor(text) {
  const docs = new Map();
  for (const m of text.matchAll(/\[d(\d+):b(\d+)\] ([^\n]*)/g)) {
    const doc = Number(m[1]);
    const block = Number(m[2]);
    const entry = docs.get(doc) ?? { last: 0, firstLine: "" };
    entry.last = Math.max(entry.last, block);
    if (block === 0 || !entry.firstLine) entry.firstLine = m[3].replace(/^--- Page \d+ ---\s*/, "");
    docs.set(doc, entry);
  }
  const topics = [];
  for (const [doc, { last, firstLine }] of docs) {
    const words = (firstLine || "Material").split(/\s+/).slice(0, 4).join(" ").replace(/[:.,]+$/, "");
    const mid = Math.floor(last / 2);
    topics.push({
      title: `${words} (part 1)`,
      objectives: [`Explain the key ideas in ${words}`, `Recall the main facts from ${words}`, "Answer exam-style questions on this section"],
      sources: [{ documentId: doc, fromBlock: 0, toBlock: mid }],
    });
    if (last > mid) {
      topics.push({
        title: `${words} (part 2)`,
        objectives: [`Describe how ${words} develops`, "Compare the examples given in the material"],
        sources: [{ documentId: doc, fromBlock: mid + 1, toBlock: last }],
      });
    }
  }
  return { topics };
}

function userText(body) {
  const parts = [];
  for (const msg of body.messages ?? []) {
    if (typeof msg.content === "string") parts.push(msg.content);
    else for (const c of msg.content ?? []) if (c.type === "text") parts.push(c.text);
  }
  return parts.join("\n");
}

function respond(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json", "request-id": `req_mock_${Date.now()}` });
  res.end(JSON.stringify(payload));
}

export function createMockAnthropic() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.method === "GET" && req.url === "/health") return respond(res, 200, { ok: true });
      if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) {
        return respond(res, 404, { type: "error", error: { type: "not_found_error", message: "Not found" } });
      }
      const body = JSON.parse(raw || "{}");
      requests.push({ headers: req.headers, body });
      const text = userText(body);

      if (text.includes("TRIGGER_500")) {
        return respond(res, 500, { type: "error", error: { type: "api_error", message: "Mock server error" } });
      }
      const refusal = text.includes("TRIGGER_REFUSAL");
      respond(res, 200, {
        id: `msg_mock_${requests.length}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: refusal ? [] : [{ type: "text", text: JSON.stringify(topicPlanFor(text)) }],
        stop_reason: refusal ? "refusal" : "end_turn",
        stop_sequence: null,
        stop_details: refusal ? { type: "refusal", category: null, explanation: "Mock refusal" } : null,
        usage: {
          input_tokens: Math.ceil(raw.length / 4),
          output_tokens: 250,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      });
    });
  });
  return {
    requests,
    listen: (port = 0) =>
      new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mock = createMockAnthropic();
  const url = await mock.listen(Number(process.env.PORT ?? 3199));
  console.log(`mock Anthropic API listening on ${url}`);
}
