const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rooka-seasonal-")), "test.db");
delete process.env.NEW_YEAR_OFFER_LIVE;

const db = require("./services/db");
const s = require("./services/seasonalMessages");
const { runFestive } = require("./scripts/send-festive-message");
const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));
const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));
const quiet = () => {};

(async () => {
  await new Promise((r) => db.serialize(r));
  await new Promise((r) => setTimeout(r, 1500));

  // Copy: complete, every coach has lines, the offer has a link and names no amount.
  for (const lang of ["en", "nl", "de", "es", "fr", "pt"]) {
    for (const tone of ["Friendly", "Strict with data", "cheerleader", "custom"]) {
      const u = { username: "Sanne Smit", language: lang, coach_tone: tone, coach_name: "Kees", subscription_tier: "free" };
      const withOffer = s.buildMessage("newYear", u, { offer: true });
      assert.ok(withOffer.chat.includes("Sanne") && withOffer.chat.includes(`](${s.UPGRADE})`));
      assert.ok(!s.buildMessage("newYear", { ...u, subscription_tier: "rooka_plus" }, { offer: true }).chat.includes(s.UPGRADE));
      assert.ok(!s.buildMessage("newYear", u).chat.includes(s.UPGRADE));
    }
    const m = s.buildMessage("festive", { username: "kim-8888", language: lang }, { offer: true });
    assert.ok(!m.chat.includes("kim") && !/[€$£]/.test(m.chat) && !/Rooka/.test(m.chat));
    // Apple: no advertising in a push.
    for (const p of [s.COPY[lang].festivePush, s.COPY[lang].newYearPush]) assert.ok(!/rooka\+|%|40/.test(p.title + p.body));
    assert.strictEqual(new Set(Object.values(s.COPY[lang].newYear).map((f) => f(() => ""))).size, 3);
  }

  const add = (id, name, tz, tier, extra = {}) =>
    run(`INSERT INTO users (id, username, timezone, subscription_tier, language, role, is_test_account) VALUES (?, ?, ?, ?, 'nl', ?, ?)`, [
      id, name, tz, tier, extra.role || "user", extra.test || 0,
    ]);
  await add(101, "Anna", "Pacific/Auckland", "free");
  await add(102, "Bram", "Europe/Amsterdam", "free");
  await add(103, "Cato", "America/New_York", "rooka_plus");
  await add(104, "Daan", null, "free"); // no zone: Amsterdam
  await add(105, "Test", "Europe/Amsterdam", "free", { test: 1 });
  await add(106, "Baas", "Europe/Amsterdam", "admin", { role: "admin" });

  // Festive: refuses while the offer isn't live, then only free athletes, once.
  await assert.rejects(runFestive({ send: true, log: quiet }), /NEW_YEAR_OFFER_LIVE/);
  const pushes = [];
  const pushFn = async (id, p) => pushes.push({ id, ...p });
  assert.strictEqual((await runFestive({ log: quiet })).count, 3);
  assert.strictEqual((await all(`SELECT 1 FROM chat_history`)).length, 0);
  process.env.NEW_YEAR_OFFER_LIVE = "1";
  assert.strictEqual((await runFestive({ send: true, pushFn, log: quiet })).sent, 3);
  assert.deepStrictEqual(pushes.map((p) => p.id), [101, 102, 104]);
  assert.strictEqual((await runFestive({ send: true, pushFn, log: quiet })).sent, 0);

  // New year: each at their own midnight, silent, once, nobody in the afternoon.
  pushes.length = 0;
  const at = (iso) => s.sendDueNewYearMessages({ now: Date.parse(iso), pushFn });
  assert.strictEqual(await at("2026-12-31T10:55:00Z"), 0);
  assert.strictEqual(await at("2026-12-31T11:00:00Z"), 1); // Auckland, UTC+13
  assert.strictEqual(await at("2026-12-31T22:55:00Z"), 0);
  assert.strictEqual(await at("2026-12-31T23:00:00Z"), 3); // Amsterdam, no zone, admin
  assert.strictEqual(await at("2026-12-31T23:05:00Z"), 0);
  assert.strictEqual(await at("2027-01-01T05:00:00Z"), 1); // New York
  assert.deepStrictEqual(pushes.map((p) => p.id), [101, 102, 104, 106, 103]);
  assert.ok(pushes.every((p) => p.sound === null));
  const rows = await all(`SELECT user_id, content FROM chat_history WHERE payload_json = ? ORDER BY user_id`, [s.NEW_YEAR_MARKER]);
  assert.deepStrictEqual(rows.filter((r) => r.content.includes(s.UPGRADE)).map((r) => r.user_id), [101, 102, 104]);
  await add(107, "Laat", "Europe/Amsterdam", "free");
  assert.strictEqual(await at("2027-01-01T13:00:00Z"), 0);
  assert.strictEqual(await at("2028-01-01T00:00:00Z"), 0);
  assert.ok(!s.offerIsLive(Date.parse("2027-02-01T00:00:00Z")));

  console.log("✅ seasonal messages");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
