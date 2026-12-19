import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isolate DB state
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-test-pii-usage-evidence-"));
process.env.DATA_DIR = tmpDir;

process.env.PII_RESPONSE_SANITIZATION = "true";
process.env.PII_RESPONSE_SANITIZATION_MODE = "redact";
process.env.PII_TEST_BYPASS_MIN_WINDOW = "true";

import { createPiiSseTransform } from "../../src/lib/streamingPiiTransform.ts";
import { createCredentialSseTransform } from "../../src/lib/streamingCredentialTransform.ts";

async function testTransform(transform: TransformStream, inputChunks: string[]): Promise<string> {
  const writer = transform.writable.getWriter();
  const reader = transform.readable.getReader();

  const writePromise = (async () => {
    for (const chunk of inputChunks) {
      await writer.write(new TextEncoder().encode(chunk));
    }
    await writer.close();
  })();

  const outputChunks: string[] = [];
  let res = await reader.read();
  while (!res.done) {
    outputChunks.push(new TextDecoder().decode(res.value));
    res = await reader.read();
  }

  await writePromise;
  return outputChunks.join("");
}

type DataEvent = {
  choices?: Array<{ delta?: { content?: string } }>;
  usage?: {
    usage_evidence?: Record<string, { source?: string; method?: string }>;
  };
};

function dataEvents(sse: string): DataEvent[] {
  return sse
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l.slice(6).trim().startsWith("{"))
    .map((l) => JSON.parse(l.slice(6)));
}

function assembledContent(events: DataEvent[]): string {
  return events.map((e) => e.choices?.[0]?.delta?.content ?? "").join("");
}

const EXPECTED_EVIDENCE = {
  input: { source: "reported" },
  output: { source: "reported" },
  cacheRead: { source: "reported" },
  cacheCreation: { source: "unknown" },
};

const OPENAI_USAGE_STREAM = [
  `data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"Hello world"}}]}\n\n`,
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    choices: [],
    usage: {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      usage_evidence: EXPECTED_EVIDENCE,
    },
  })}\n\n`,
  `data: [DONE]\n\n`,
];

test("PII transform keeps usage_evidence out of the content tail", async () => {
  const output = await testTransform(
    createPiiSseTransform({ windowSize: 10 }),
    OPENAI_USAGE_STREAM
  );
  const events = dataEvents(output);

  assert.equal(assembledContent(events), "Hello world");
  const usageEvent = events.find((e) => e.usage);
  assert.ok(usageEvent, "usage chunk must still be emitted");
  assert.deepEqual(usageEvent.usage?.usage_evidence, EXPECTED_EVIDENCE);
});

test("credential transform keeps usage_evidence out of the content tail", async () => {
  const output = await testTransform(
    createCredentialSseTransform({ windowSize: 10 }),
    OPENAI_USAGE_STREAM
  );
  const events = dataEvents(output);

  assert.equal(assembledContent(events), "Hello world");
  const usageEvent = events.find((e) => e.usage);
  assert.ok(usageEvent, "usage chunk must still be emitted");
  assert.deepEqual(usageEvent.usage?.usage_evidence, EXPECTED_EVIDENCE);
});

test("PII transform keeps Gemini usageMetadata strings out of answer text", async () => {
  const output = await testTransform(createPiiSseTransform({ windowSize: 5 }), [
    `data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":2,"totalTokenCount":12,"serviceTier":"standard"}}\n\n`,
    `data: [DONE]\n\n`,
  ]);
  const events = dataEvents(output) as Array<{
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: Record<string, unknown>;
  }>;

  const text = events
    .flatMap((e) => e.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("");
  assert.equal(text, "Hi");
  const usage = events.find((e) => e.usageMetadata)?.usageMetadata;
  assert.equal(usage?.serviceTier, "standard");
});

test("PII transform keeps Gemini usage-only chunk from leaking or dropping text", async () => {
  const output = await testTransform(createPiiSseTransform({ windowSize: 5 }), [
    `data: {"candidates":[{"content":{"parts":[{"text":"Hello world"}]}}]}\n\n`,
    `data: {"candidates":[],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":2,"totalTokenCount":12,"serviceTier":"standard"}}\n\n`,
    `data: [DONE]\n\n`,
  ]);
  const events = dataEvents(output) as Array<{
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: Record<string, unknown>;
  }>;

  const text = events
    .flatMap((e) => e.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("");
  assert.equal(text, "Hello world");
  const usage = events.find((e) => e.usageMetadata)?.usageMetadata;
  assert.equal(usage?.serviceTier, "standard");
});

test("PII transform keeps Claude usage_evidence out of block text", async () => {
  const claudeStream = [
    `event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet","content":[],"usage":{"input_tokens":10,"output_tokens":1,"usage_evidence":${JSON.stringify(EXPECTED_EVIDENCE)}}}}\n\n`,
    `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n`,
    `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello world"}}\n\n`,
    `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
    `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":5,"usage_evidence":${JSON.stringify(EXPECTED_EVIDENCE)}}}\n\n`,
    `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
  ];
  const output = await testTransform(createPiiSseTransform({ windowSize: 10 }), claudeStream);
  const rawEvents = output
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l.slice(6).trim().startsWith("{"))
    .map((l) => JSON.parse(l.slice(6))) as Array<{
    type?: string;
    delta?: { text?: string };
    message?: { usage?: { usage_evidence?: unknown } };
    usage?: { usage_evidence?: unknown };
  }>;
  const text = rawEvents
    .filter((e) => e.type === "content_block_delta" && e.delta?.text !== undefined)
    .map((e) => e.delta?.text ?? "")
    .join("");
  assert.equal(text, "Hello world");
  const start = rawEvents.find((e) => e.type === "message_start");
  assert.deepEqual(start?.message?.usage?.usage_evidence, EXPECTED_EVIDENCE);
  const delta = rawEvents.find((e) => e.type === "message_delta");
  assert.deepEqual(delta?.usage?.usage_evidence, EXPECTED_EVIDENCE);
});

test("PII transform keeps Responses usage_evidence out of answer text", async () => {
  const responsesStream = [
    `data: {"type":"response.output_text.delta","sequence_number":0,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"Hello world"}\n\n`,
    `data: {"type":"response.output_text.done","sequence_number":1,"item_id":"msg_1","output_index":0,"content_index":0,"text":"Hello world"}\n\n`,
    `data: ${JSON.stringify({
      type: "response.completed",
      sequence_number: 2,
      response: {
        id: "resp_1",
        status: "completed",
        output: [],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          total_tokens: 15,
          usage_evidence: EXPECTED_EVIDENCE,
        },
      },
    })}\n\n`,
  ];
  const output = await testTransform(createPiiSseTransform({ windowSize: 10 }), responsesStream);
  const rawEvents = output
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l.slice(6).trim().startsWith("{"))
    .map((l) => JSON.parse(l.slice(6))) as Array<{
    type?: string;
    delta?: string;
    response?: { usage?: { usage_evidence?: unknown } };
  }>;
  const text = rawEvents
    .filter((e) => e.type === "response.output_text.delta")
    .map((e) => e.delta ?? "")
    .join("");
  assert.equal(text, "Hello world");
  assert.ok(!output.includes('"source":"Hello'), "answer tail must not be spliced into usage");
  const completed = rawEvents.find((e) => e.type === "response.completed");
  assert.deepEqual(completed?.response?.usage?.usage_evidence, EXPECTED_EVIDENCE);
});
