const assert = require("assert");
const {
  normalizeReplyTo,
  toPayloadJson,
  parseReplyFromPayload,
  formatPromptWithReply,
  formatHistoryContent,
} = require("./services/chatReply");

const ok = (label) => console.log(`✅ ${label}`);

assert.strictEqual(normalizeReplyTo(null), null);
assert.strictEqual(normalizeReplyTo({ content: "   " }), null);

const coachReply = normalizeReplyTo({ id: "42-1", role: "coach", content: "  Keep   Tuesday easy.\n\nNo intervals. " });
assert.deepStrictEqual(coachReply, {
  id: "42-1",
  role: "coach",
  content: "Keep Tuesday easy. No intervals.",
  preview: "Keep Tuesday easy. No intervals.",
});
ok("Normalizes replyTo and collapses whitespace");

const payloadStr = toPayloadJson(coachReply);
const parsed = parseReplyFromPayload(payloadStr);
assert.strictEqual(parsed.id, "42-1");
assert.strictEqual(parsed.role, "coach");
assert.strictEqual(parsed.content, "Keep Tuesday easy. No intervals.");
assert.strictEqual(parseReplyFromPayload(JSON.stringify({ type: "ai_consent" })), null);
ok("Serializes and parses reply payload_json cleanly");

const prompt = formatPromptWithReply("Can we swap that to Wednesday?", coachReply);
assert.ok(prompt.includes('Replying specifically to your earlier message: "Keep Tuesday easy. No intervals."'));
assert.ok(prompt.endsWith("Can we swap that to Wednesday?"));

const selfReply = normalizeReplyTo({ id: 99, role: "user", content: "My knee felt tight" });
const selfPrompt = formatPromptWithReply("It feels fine today!", selfReply);
assert.ok(selfPrompt.includes('Replying specifically to their own earlier message: "My knee felt tight"'));

assert.strictEqual(formatHistoryContent("Hello", null), "Hello");
assert.ok(formatHistoryContent("Sure", payloadStr).includes("Keep Tuesday easy. No intervals."));
ok("Formats LLM prompt and history rows with direct-reply context");

console.log("All chatReply checks passed.");
