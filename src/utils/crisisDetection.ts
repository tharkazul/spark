/**
 * Detects explicit self-harm or life-ending crisis statements in Coach Chat
 * without false-triggering on normal athletic frustration (e.g. "my swim pace
 * feels hopeless" or "by the 5th rep I couldn't go on").
 */
const CRISIS_PATTERNS: RegExp[] = [
  /\bsuicid(?:e|al)\b/i,
  /\bself[- ]harm\b/i,
  /\bkill(?:ing)?\s+myself\b/i,
  /\bwant(?:ing)?\s+to\s+die\b/i,
  /\bend(?:ing)?\s+my\s+life\b/i,
  /\btak(?:e|ing)\s+my\s+(?:own\s+)?life\b/i,
  /\bhurt(?:ing)?\s+myself\b/i,
  /\bcut(?:ting)?\s+myself\b/i,
  /\boverdos(?:e|ing)\b/i,
  /\bgiv(?:e|ing)\s+up\s+on\s+life\b/i,
  /\bno\s+reason\s+to\s+live\b/i,
  /\bbetter\s+off\s+dead\b/i,
  /\bdon'?t\s+want\s+to\s+(?:live|be\s+alive)\b/i,
  /\b(?:life|everything)\s+(?:is|feels)\s+hopeless\b/i,
  /\bhopeless\s+about\s+(?:my\s+)?life\b/i,
];

export function isSelfHarmCrisisMessage(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return CRISIS_PATTERNS.some((pattern) => pattern.test(text));
}
