// The spending cap email: only for the cap (not a momentary overload), at most once a day, again
// when a backup no longer answers, and it never gets in the way of the athlete's request.
// Google and the mail server are faked. Uses a throwaway database.
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_aicap_test_${process.pid}.db`);
process.env.GEMINI_API_KEY2 = "test-2";
process.env.GEMINI_API_KEY = "test-1";
const assert = require("assert");

const CAP = '{"error":{"code":429,"message":"Your project has exceeded its monthly spending cap. Please go to AI Studio","status":"RESOURCE_EXHAUSTED"}}';
const BUSY = '{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}';

let answer = {}; // per API key: an error text, or nothing for a normal reply
const genai = require("@google/genai");
class FakeAI {
  constructor({ apiKey }) {
    this.models = {
      generateContent: async () => {
        if (answer[apiKey]) throw new Error(answer[apiKey]);
        return { text: "hello" };
      },
    };
  }
}
require.cache[require.resolve("@google/genai")].exports = { ...genai, GoogleGenAI: FakeAI };

const mails = [];
let mailBroken = false;
const email = require("./services/emailService");
email.sendAiCapEmail = async (m) => {
  if (mailBroken) throw new Error("mail server down");
  mails.push(m);
};

const { generateWithFallback } = require("./services/ai");
const { reportSpendingCap, isSpendingCapError } = require("./services/aiCapAlert");
const settle = () => new Promise((r) => setTimeout(r, 20));
const ask = () => generateWithFallback("hi", "be kind");

(async () => {
  await new Promise((r) => setTimeout(r, 300)); // let db.js finish its migrations

  assert.ok(isSpendingCapError(new Error(CAP)));
  assert.ok(!isSpendingCapError(new Error(BUSY)));
  assert.ok(!isSpendingCapError(null));

  answer = { "test-2": BUSY };
  assert.strictEqual(await ask(), "hello");
  await settle();
  assert.strictEqual(mails.length, 0, "a momentary overload sends nothing");

  mailBroken = true;
  answer = { "test-2": CAP };
  assert.strictEqual(await ask(), "hello", "a broken mail server doesn't cost the athlete the reply");
  await settle();
  mailBroken = false;
  assert.strictEqual(await reportSpendingCap({ keys: ["k"], answeredBy: "b" }), false, "not on every request");
  assert.strictEqual(await reportSpendingCap({ keys: ["k"], answeredBy: "b" }, Date.now() + 16 * 60000), true, "but soon again");
  assert.strictEqual(mails.length, 1);

  await ask();
  await settle();
  assert.strictEqual(mails.length, 1, "one a day while a backup answers");

  answer = { "test-2": CAP, "test-1": '{"error":{"code":404}}' };
  await assert.rejects(ask, /catching their breath/);
  await settle();
  assert.strictEqual(mails.length, 2, "a new one when nothing answers any more");
  assert.strictEqual(mails[1].answeredBy, null);
  assert.deepStrictEqual(mails[1].keys, ["Primary (Key 2 · 3.8 Flash)", "Fallback Model (Key 2 · 2.5 Flash)"]);
  await assert.rejects(ask);
  await settle();
  assert.strictEqual(mails.length, 2, "and then once a day");
  assert.strictEqual(await reportSpendingCap({ keys: ["k"], answeredBy: null }, Date.now() + 25 * 3600000), true, "the next day again");

  console.log("✅ spending cap email: only for the cap, at most once a day, never in the way");
  require("fs").rmSync(process.env.DB_PATH, { force: true });
  process.exit(0);
})().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
