/**
 * Direct-reply helpers for chat messages.
 *
 * When the athlete swipes a message to reply to it, the app sends `replyTo: { id, role, content }`.
 * We store a compact copy in `chat_history.payload_json` (type: "reply") so the UI renders the
 * quoted preview across reloads, while injecting a clear, explicit note into the LLM prompt so
 * the coach knows which specific message is being answered alongside the surrounding history.
 */

const MAX_PREVIEW_CHARS = 300;
const MAX_PROMPT_CHARS = 600;

function collapseWhitespace(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}

/**
 * Validates and normalizes an incoming `replyTo` object from POST /api/chat.
 * Returns null if missing or empty.
 */
function normalizeReplyTo(raw) {
  if (!raw || typeof raw !== "object") return null;
  const cleaned = collapseWhitespace(raw.content);
  if (!cleaned) return null;
  const role = raw.role === "user" ? "user" : "coach";
  const out = {
    role,
    content: truncate(cleaned, MAX_PROMPT_CHARS),
    preview: truncate(cleaned, MAX_PREVIEW_CHARS),
  };
  if (raw.id !== undefined && raw.id !== null && String(raw.id).trim() !== "") {
    out.id = String(raw.id).trim().slice(0, 64);
  }
  return out;
}

/** Serialized `payload_json` for storing a user's reply reference in `chat_history`. */
function toPayloadJson(replyTo) {
  if (!replyTo) return null;
  const payload = {
    type: "reply",
    replyTo: {
      ...(replyTo.id ? { id: replyTo.id } : {}),
      role: replyTo.role,
      content: replyTo.preview || truncate(collapseWhitespace(replyTo.content), MAX_PREVIEW_CHARS),
    },
  };
  return JSON.stringify(payload);
}

/** Extracts a normalized reply reference from a stored `chat_history.payload_json` value. */
function parseReplyFromPayload(payloadJson) {
  if (!payloadJson) return null;
  try {
    const obj = typeof payloadJson === "string" ? JSON.parse(payloadJson) : payloadJson;
    if (!obj || obj.type !== "reply" || !obj.replyTo) return null;
    return normalizeReplyTo(obj.replyTo);
  } catch (_) {
    return null;
  }
}

/**
 * Formats the current user turn for the LLM when it is a direct reply to a specific message.
 * Surrounding chat history is still passed as usual; this adds the explicit link to the quoted message.
 */
function formatPromptWithReply(message, replyTo) {
  const text = String(message || "");
  if (!replyTo || !replyTo.content) return text;
  const author = replyTo.role === "user" ? "their own earlier message" : "your earlier message";
  const header = `[Replying specifically to ${author}: "${replyTo.content}"]`;
  return text ? `${header}\n\n${text}` : header;
}

/** Formats a historical user message row for `cleanHistory` so follow-up turns remember what was quoted. */
function formatHistoryContent(content, payloadJson) {
  const reply = parseReplyFromPayload(payloadJson);
  if (!reply) return content;
  return formatPromptWithReply(content, reply);
}

module.exports = {
  normalizeReplyTo,
  toPayloadJson,
  parseReplyFromPayload,
  formatPromptWithReply,
  formatHistoryContent,
};
