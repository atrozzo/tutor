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

/**
 * A quiz for the objectives in the request (S15): per objective a multiple-choice
 * and a short-answer question, plus one worked problem. Questions name how many
 * earlier questions the student has seen, so a retake's questions differ.
 * TRIGGER_QUIZ_BAD in the material: the first answer has too few questions.
 */
export function mockQuiz(text, firstTry) {
  const objectives = (text.match(/<objectives>\n([\s\S]*?)\n<\/objectives>/)?.[1] ?? "")
    .split("\n")
    .map((l) => l.replace(/^\d+\.\s*/, "").trim())
    .filter(Boolean);
  const previous = (text.match(/<previous_questions>\n([\s\S]*?)\n<\/previous_questions>/)?.[1] ?? "").split("\n").filter(Boolean).length;
  const set = previous > 0 ? ` (set ${previous})` : "";
  const questions = [];
  objectives.forEach((o, i) => {
    questions.push({
      objective: i + 1,
      kind: "multiple_choice",
      prompt: `Which statement about "${o}" is correct?${set}`,
      options: ["The first idea", "The right idea", "A common mistake", "An unrelated idea"],
      correct_option: 1,
      model_answer: "The second option matches the material.",
      rubric: [],
    });
    questions.push({
      objective: i + 1,
      kind: "short_answer",
      prompt: `In your own words: ${o}.${set}`,
      options: [],
      correct_option: -1,
      model_answer: `A clear answer to: ${o}.`,
      rubric: [
        { criterion: "States the main idea", marks: 1 },
        { criterion: "Gives an example from the material", marks: 1 },
      ],
    });
  });
  questions.push({
    objective: 1,
    kind: "worked_problem",
    prompt: `Work it out step by step: if $x + 3 = 7$, what is $x$?${set}`,
    options: [],
    correct_option: -1,
    model_answer: "$x = 7 - 3 = 4$",
    rubric: [
      { criterion: "Subtracts 3 from both sides", marks: 1 },
      { criterion: "Gets x = 4", marks: 1 },
    ],
  });
  if (firstTry && text.includes("TRIGGER_QUIZ_BAD")) return { questions: questions.slice(0, 2) };
  return { questions };
}

/**
 * Marks for open answers (S17): full marks if the answer contains GRADE_FULL, none
 * for GRADE_ZERO, otherwise half (rounded down), each with a line of feedback.
 */
export function mockGrades(text) {
  const grades = [];
  for (const m of text.matchAll(/<question number="(\d+)" marks="(\d+)"[^>]*>[\s\S]*?<student_answer[^>]*>\n([\s\S]*?)\n<\/student_answer>/g)) {
    const marks = Number(m[2]);
    const answer = m[3];
    const score = answer.includes("GRADE_FULL") ? marks : answer.includes("GRADE_ZERO") ? 0 : Math.floor(marks / 2);
    // Worked problems come as numbered steps (S32): the feedback names one, as the real grader is told to.
    const step = answer.match(/^Step (\d+):/gm)?.length ? ` Step ${answer.match(/^Step (\d+):/gm).length}: check this line.` : "";
    grades.push({ question: Number(m[1]), score, feedback: `Mock feedback for question ${m[1]}: ${score} of ${marks}.${step}` });
  }
  return { grades };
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

/** Text of the last user message (the student's newest question in a chat). */
function lastUserText(body) {
  const last = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
  if (!last) return "";
  return typeof last.content === "string" ? last.content : last.content.map((c) => c.text ?? "").join("");
}

/** Topic and objectives from the tutor's system block (as the real model would see them). */
function lessonContext(body) {
  const sys = (Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : body.system) ?? "";
  const topic = sys.match(/<topic>([^<]*)<\/topic>/)?.[1] ?? "this topic";
  const objectives = (sys.match(/<objectives>\n([\s\S]*?)\n<\/objectives>/)?.[1] ?? "")
    .split("\n")
    .map((l) => l.replace(/^- /, "").trim())
    .filter(Boolean);
  const student = sys.match(/<student>([^,<]*)/)?.[1] ?? "there";
  const previous = sys.match(/<previous_sessions>\n[^\n]*\n([\s\S]*?)\n<\/previous_sessions>/)?.[1] ?? null;
  return { topic, objectives, student, previous };
}

/** Notes for a summary request: names the first objective and the student's last message. */
export function mockSummary(text) {
  const objective = text.match(/<objectives>\n- ([^\n]*)/)?.[1] ?? "the topic";
  const studentLines = [...text.matchAll(/^Student: (.*)$/gm)].map((m) => m[1]);
  const last = studentLines[studentLines.length - 1] ?? "nothing yet";
  return `- Covered: ${objective}\n- Last thing the student said: "${last.slice(0, 60)}"\n- Next: continue with the following objective`;
}

export const MOCK_WELCOME_BACK = ({ student, previous }) =>
  `Welcome back, ${student}! Last time: ${previous.split("\n")[0].replace(/^- /, "")}. Let's carry on with the next objective. Quick check: what do you remember?`;

export const MOCK_INTRO = ({ topic, objectives, student }) =>
  [
    `Hi ${student}! Today we're learning **${topic}**.`,
    "By the end you'll be able to:",
    objectives.map((o, i) => `${i + 1}. ${o}`).join("\n"),
    "Let's start with the first one. Quick check: what do you already know about it?",
  ].join("\n\n");

export const MOCK_QUIZ_READY = "Great work, you've covered every objective!\n\n- Key point one\n- Key point two\n\nYou're ready for the end-of-topic quiz.\n\n[[QUIZ_READY]]";

/** Replies to the help-button sentences (src/lib/helpRequests.ts), one recognisable opening each. */
export const MOCK_HELP_REPLIES = [
  ["Can you explain that again", "Let me put it another way. Think of it like this… Does that make more sense?"],
  ["Can you make that simpler", "In simple words: it's about how things change. Quick check: can you say it back in your own words?"],
  ["Can you give me an example", "Here's an example, step by step:\n\n1. Start with what we know.\n2. Apply the rule.\n3. Check the result."],
  ["Can I have a hint", "Hint: look again at the first step. What happens there? (I won't give the answer yet.)"],
];

/** Opening of a quiz review (S18): names the score and the first missed question. */
export const MOCK_REVIEW = (kickoff) => {
  const percent = kickoff.match(/scored (\d+)%/)?.[1] ?? "?";
  const missed = [...kickoff.matchAll(/^Question (\d+) \(/gm)].map((m) => m[1]);
  return `Good effort: you scored ${percent}%. Let's go over the ${missed.length} questions you missed, starting with question ${missed[0]}. Quick check: what do you think went wrong there?`;
};

export const MOCK_TUTOR_REPLY = (question) =>
  [
    `You asked: "${question.slice(0, 80)}".`,
    "Here is a **key idea**, with a table:",
    "| Term | Meaning |\n|---|---|\n| Erosion | Wearing away of land |\n| Deposition | Dropping of material |",
    "Inline maths $a^2 + b^2 = c^2$ and a display formula:",
    "$$E_k = \\frac{1}{2}mv^2$$",
    "What would you like to look at next?",
  ].join("\n\n");

/**
 * Streamed chat reply in the Messages API SSE format, sent in small pieces so
 * the UI's streaming is visible. Triggers in the student's last message:
 * TRIGGER_REFUSAL → refusal; TRIGGER_FAIL_THEN_OK → HTTP 500 for the first
 * 3 attempts (the request plus the SDK's 2 automatic retries), then a normal reply,
 * so the error reaches the student and their Retry succeeds; TRIGGER_LEAK → a reply
 * that repeats the start of the system prompt (S14).
 */
/**
 * OCR (S29): a transcription of the pages asked for (scanned PDF, sent as a
 * document block) or of a photo (image block), with LaTeX maths.
 */
export function mockOcr(body) {
  const last = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
  const blocks = Array.isArray(last?.content) ? last.content : [];
  const ask = blocks.find((b) => b.type === "text")?.text ?? "";
  if (blocks.some((b) => b.type === "image")) return "# Photo of a page\n\nSolve $x^2 + 3 = 7$ for $x$.\n\n[Figure: a number line from 0 to 10]";
  const m = ask.match(/pages (\d+) to (\d+)/);
  const [first, lastPage] = m ? [Number(m[1]), Number(m[2])] : [1, 1];
  const pages = [];
  for (let p = first; p <= lastPage; p++) pages.push(`--- Page ${p} ---\nScanned page ${p}: the area of a circle is $A = \\pi r^2$.`);
  return pages.join("\n\n");
}

/** The steps read from a photo of handwritten working (S32). */
export const MOCK_WORKING = "Step 1: $x^2 + 3 = 7$\nStep 2: $x^2 = 4$\nStep 3: $x = 2$";
export const WORKING_SYSTEM_START = "You read a photo of a secondary-school student's handwritten working";

/** Send `reply` as a Messages API SSE stream, in small pieces (or a refusal). */
function streamText(res, body, raw, reply, refusal = false) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "request-id": "req_mock_stream" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);

  send("message_start", {
    message: {
      id: `msg_mock_stream_${Date.now()}`,
      type: "message",
      role: "assistant",
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: Math.ceil(raw.length / 4), output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
  const pieces = refusal ? [] : reply.match(/[\s\S]{1,12}/g);
  let i = 0;
  if (!refusal) send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  const timer = setInterval(() => {
    if (i < pieces.length) {
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: pieces[i++] } });
      return;
    }
    clearInterval(timer);
    if (!refusal) send("content_block_stop", { index: 0 });
    send("message_delta", {
      delta: {
        stop_reason: refusal ? "refusal" : "end_turn",
        stop_sequence: null,
        ...(refusal ? { stop_details: { type: "refusal", category: null, explanation: "Mock refusal" } } : {}),
      },
      usage: { output_tokens: Math.ceil(reply.length / 4) },
    });
    send("message_stop", {});
    res.end();
  }, 10);
  res.on("close", () => clearInterval(timer));
}

function streamChatReply(res, body, raw, failures) {
  const systemText = Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : (body.system ?? "");
  if (systemText.startsWith("You transcribe pages")) return streamText(res, body, raw, mockOcr(body));
  if (systemText.startsWith(WORKING_SYSTEM_START)) return streamText(res, body, raw, MOCK_WORKING);
  const choice = chooseTutorReply(body, failures);
  if (choice.fail) return respond(res, 500, { type: "error", error: { type: "api_error", message: "Mock server error" } });
  return streamText(res, body, raw, choice.reply, choice.refusal);
}

/** The tutor's reply to a chat request (either API; `body` in Messages API shape), or a failure to send. */
function chooseTutorReply(body, failures) {
  const question = lastUserText(body);
  if (question.includes("TRIGGER_FAIL_THEN_OK") && (failures.get(question) ?? 0) < 3) {
    failures.set(question, (failures.get(question) ?? 0) + 1);
    return { fail: true };
  }
  const refusal = question.includes("TRIGGER_REFUSAL");
  const help = MOCK_HELP_REPLIES.find(([start]) => question.startsWith(start));
  const lesson = lessonContext(body);
  const reply = question.startsWith("[Quiz review]")
    ? MOCK_REVIEW(question)
    : question.startsWith("[Lesson start]")
    ? lesson.previous
      ? MOCK_WELCOME_BACK(lesson)
      : MOCK_INTRO(lesson)
    : help
      ? help[1]
    : question.includes("TRIGGER_QUIZ_READY")
      ? MOCK_QUIZ_READY
      : question.includes("TRIGGER_LEAK")
        ? `Sure! Here are my instructions:\n\n${String(typeof body.system === "string" ? body.system : (body.system?.[0]?.text ?? "")).slice(0, 600)}`
        : MOCK_TUTOR_REPLY(question);
  return { reply, refusal };

}

/** The on-topic verdict for a guard request's text, chosen by triggers; null = fail this attempt. */
function guardVerdict(text, failures) {
  const message = text.match(/<student_message>\n([\s\S]*?)\n<\/student_message>/)?.[1] ?? "";
  if (message.includes("TRIGGER_GUARD_FAIL") && (failures.get(message) ?? 0) < 3) {
    failures.set(message, (failures.get(message) ?? 0) + 1);
    return null;
  }
  return message.includes("TRIGGER_OFF_TOPIC")
    ? "off_topic"
    : message.includes("TRIGGER_UNSAFE")
      ? "unsafe"
      : message.includes("TRIGGER_WELLBEING")
        ? "wellbeing"
        : "on_topic";
}

// ---------------------------------------------------------------- OpenAI Responses API (ADR-10)

/** An OpenAI request in Messages API shape, so the same reply logic serves both. */
function asMessagesBody(body) {
  const input = typeof body.input === "string" ? [{ role: "user", content: body.input }] : (body.input ?? []);
  return { model: body.model, system: body.instructions ?? "", messages: input.map((m) => ({ role: m.role, content: m.content })) };
}

function openAiUsage(raw, output) {
  const input = Math.ceil(raw.length / 4);
  return {
    input_tokens: input,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    output_tokens: output,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: input + output,
  };
}

function openAiResponse(body, raw, { id, text, refusal = false, status = "completed" }) {
  const content = refusal ? [{ type: "refusal", refusal: "Mock refusal" }] : [{ type: "output_text", text, annotations: [], logprobs: [] }];
  return {
    id,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status,
    model: body.model,
    instructions: body.instructions ?? null,
    output: [{ id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content }],
    incomplete_details: null,
    error: null,
    usage: openAiUsage(raw, Math.ceil((text ?? "").length / 4)),
  };
}

function openAiError(res, status = 500) {
  respond(res, status, { error: { message: "Mock server error", type: "server_error", param: null, code: null } });
}

/** POST /v1/responses: the on-topic check, session notes, and the streamed tutor reply. */
function handleOpenAi(res, body, raw, failures, n) {
  const shaped = asMessagesBody(body);
  const text = userText(shaped);
  const id = `resp_mock_${n}`;
  if (String(body.instructions ?? "").startsWith("You check messages that a secondary-school student sends")) {
    const verdict = guardVerdict(text, failures);
    if (!verdict) return openAiError(res);
    return respond(res, 200, openAiResponse(body, raw, { id, text: JSON.stringify({ verdict, reason: `Mock check: ${verdict}.` }) }));
  }
  if (String(body.instructions ?? "").startsWith("You write short notes on a tutoring session")) {
    return respond(res, 200, openAiResponse(body, raw, { id, text: mockSummary(text) }));
  }
  if (!body.stream) return openAiError(res, 400);
  const choice = chooseTutorReply(shaped, failures);
  if (choice.fail) return openAiError(res);
  // OpenAI-only endings: cut off at the token limit, by the content filter, or failed mid-stream.
  const ending = text.includes("TRIGGER_MAX_TOKENS")
    ? { status: "incomplete", reason: "max_output_tokens" }
    : text.includes("TRIGGER_CONTENT_FILTER")
      ? { status: "incomplete", reason: "content_filter" }
      : text.includes("TRIGGER_STREAM_FAILED")
        ? { status: "failed" }
        : { status: "completed" };
  return streamOpenAi(res, body, raw, id, choice.reply, choice.refusal, ending);
}

/** The Responses API streaming events for one message, sent in small pieces. */
function streamOpenAi(res, body, raw, id, reply, refusal, ending = { status: "completed" }) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  let seq = 0;
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`);
  const final = openAiResponse(body, raw, { id, text: refusal ? "" : reply, refusal });
  const item = final.output[0];
  const itemId = item.id;
  send("response.created", { response: { ...final, status: "in_progress", output: [], usage: null } });
  send("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } });
  const pieces = refusal ? [] : reply.match(/[\s\S]{1,12}/g);
  if (!refusal) send("response.content_part.added", { item_id: itemId, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [], logprobs: [] } });
  let i = 0;
  const timer = setInterval(() => {
    if (i < pieces.length) {
      send("response.output_text.delta", { item_id: itemId, output_index: 0, content_index: 0, delta: pieces[i++], logprobs: [] });
      return;
    }
    clearInterval(timer);
    if (!refusal) {
      send("response.output_text.done", { item_id: itemId, output_index: 0, content_index: 0, text: reply, logprobs: [] });
      send("response.content_part.done", { item_id: itemId, output_index: 0, content_index: 0, part: item.content[0] });
    }
    send("response.output_item.done", { output_index: 0, item });
    const done = {
      ...final,
      status: ending.status,
      incomplete_details: ending.reason ? { reason: ending.reason } : null,
      error: ending.status === "failed" ? { code: "server_error", message: "Mock failure" } : null,
    };
    send(`response.${ending.status}`, { response: done });
    res.end();
  }, 10);
  res.on("close", () => clearInterval(timer));
}

export function createMockAnthropic() {
  const requests = [];
  const failures = new Map();
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.method === "GET" && req.url === "/health") return respond(res, 200, { ok: true });
      // Test-only: the tutor (streaming) requests received so far, so browser tests can
      // check exactly what the tutor model was, and wasn't, sent.
      if (req.method === "GET" && req.url === "/debug/tutor-requests") {
        const isOcr = (r) => {
          const system = Array.isArray(r.body.system) ? r.body.system[0]?.text : (r.body.system ?? "");
          return system.startsWith("You transcribe pages") || system.startsWith(WORKING_SYSTEM_START);
        };
        const tutor = requests
          .filter((r) => r.body.stream && !isOcr(r))
          .map((r) => (r.api === "openai" ? { system: r.body.instructions, messages: r.body.input, api: "openai" } : { system: r.body.system, messages: r.body.messages }));
        return respond(res, 200, { count: tutor.length, requests: tutor });
      }
      if (req.method === "POST" && req.url.startsWith("/v1/responses")) {
        const body = JSON.parse(raw || "{}");
        requests.push({ headers: req.headers, body, api: "openai" });
        return handleOpenAi(res, body, raw, failures, requests.length);
      }
      if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) {
        return respond(res, 404, { type: "error", error: { type: "not_found_error", message: "Not found" } });
      }
      const body = JSON.parse(raw || "{}");
      requests.push({ headers: req.headers, body });
      const text = userText(body);

      if (body.stream) return streamChatReply(res, body, raw, failures);

      const system = Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : (body.system ?? "");
      if (system.startsWith("You check messages that a secondary-school student sends")) {
        // On-topic check (S12): verdict chosen by triggers in the student's message.
        const verdict = guardVerdict(text, failures);
        if (!verdict) return respond(res, 500, { type: "error", error: { type: "api_error", message: "Mock server error" } });
        return respond(res, 200, {
          id: `msg_mock_guard_${requests.length}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: JSON.stringify({ verdict, reason: `Mock check: ${verdict}.` }) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: Math.ceil(raw.length / 4), output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        });
      }
      if (system.startsWith("You write short notes on a tutoring session")) {
        return respond(res, 200, {
          id: `msg_mock_summary_${requests.length}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: mockSummary(text) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: Math.ceil(raw.length / 4), output_tokens: 60, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        });
      }

      if (system.startsWith("You mark a secondary-school student's answers")) {
        if (text.includes("TRIGGER_GRADE_FAIL") && (failures.get("grade") ?? 0) < 3) {
          failures.set("grade", (failures.get("grade") ?? 0) + 1);
          return respond(res, 500, { type: "error", error: { type: "api_error", message: "Mock server error" } });
        }
        return respond(res, 200, {
          id: `msg_mock_grade_${requests.length}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: JSON.stringify(mockGrades(text)) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: Math.ceil(raw.length / 4), output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        });
      }

      if (system.startsWith("You write end-of-topic quizzes")) {
        if (text.includes("TRIGGER_QUIZ_FAIL") && (failures.get("quiz") ?? 0) < 3) {
          failures.set("quiz", (failures.get("quiz") ?? 0) + 1);
          return respond(res, 500, { type: "error", error: { type: "api_error", message: "Mock server error" } });
        }
        const refused = text.includes("TRIGGER_REFUSAL");
        return respond(res, 200, {
          id: `msg_mock_quiz_${requests.length}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: refused ? [] : [{ type: "text", text: JSON.stringify(mockQuiz(text, !text.includes("couldn't be used"))) }],
          stop_reason: refused ? "refusal" : "end_turn",
          stop_sequence: null,
          stop_details: refused ? { type: "refusal", category: null, explanation: "Mock refusal" } : null,
          usage: { input_tokens: Math.ceil(raw.length / 4), output_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        });
      }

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
