#!/usr/bin/env node
/**
 * send-festive-message.js
 *
 * Happy holidays from the coach plus the New Year's offer, to every athlete without rooka+:
 * a message in the coach chat, whose link opens the paywall, and a push with only the greeting.
 * No AI. Safe to run twice: whoever has the message already is skipped.
 *
 * Usage (from server/):
 *   node scripts/send-festive-message.js                 # dry run: who gets it, and the texts
 *   node scripts/send-festive-message.js --user 42 --send  # one athlete first, as a test
 *   node scripts/send-festive-message.js --send          # everyone without rooka+
 *
 * Needs NEW_YEAR_OFFER_LIVE=1 in server/.env, so it can't go out before the stores have the price.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const seasonal = require("../services/seasonalMessages");

async function runFestive({ send = false, userArg = null, pushFn, log = console.log } = {}) {
  const live = seasonal.offerIsLive();
  if (send && !live) throw new Error("The offer isn't marked as live: set NEW_YEAR_OFFER_LIVE=1 in server/.env once both stores have the price.");

  let where = "COALESCE(u.subscription_tier, 'free') = 'free' AND COALESCE(u.role, 'user') != 'admin'";
  const params = [];
  if (userArg) {
    // Naming someone also reaches an admin or test account, to see the message on your own phone.
    where = /^\d+$/.test(userArg) ? "u.id = ?" : "u.username = ?";
    params.push(/^\d+$/.test(userArg) ? Number(userArg) : userArg);
  }
  const users = await seasonal.recipients(seasonal.FESTIVE_MARKER, { where, params, includeTest: Boolean(userArg) });

  const languages = {};
  let sent = 0;
  for (const user of users) {
    // The preview always has the offer, whoever it is sent to.
    const shown = userArg ? { ...user, role: "user", subscription_tier: "free" } : user;
    const message = seasonal.buildMessage("festive", shown, { offer: true });
    const lang = user.language || "en";
    if (!languages[lang]) {
      languages[lang] = 0;
      log(`\n── ${lang} ──\nPush: ${message.push.title} / ${message.push.body}\nChat:\n${message.chat}`);
    }
    languages[lang] += 1;
    if (send && (await seasonal.deliver(user, message, seasonal.FESTIVE_MARKER, { pushFn }))) sent += 1;
  }
  const withPush = users.filter((u) => u.push_devices > 0).length;
  log(`\n${send ? "✅ Sent" : "🔍 Dry run"}: ${send ? sent : users.length} athlete(s), ${withPush} with notifications on. Languages: ${JSON.stringify(languages)}`);
  if (!send) log(`Nothing was sent. Offer marked as live: ${live ? "yes" : "no (NEW_YEAR_OFFER_LIVE=1 is missing)"}.`);
  return { sent, count: users.length };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--user");
  const userArg = i >= 0 ? args[i + 1] : null;
  if (i >= 0 && (!userArg || userArg.startsWith("--"))) {
    console.error("Missing value after --user");
    process.exit(1);
  }
  setTimeout(() => {
    runFestive({ send: args.includes("--send"), userArg })
      .then(() => process.exit(0))
      .catch((err) => {
        console.error("❌", err.message || err);
        process.exit(1);
      });
  }, 300); // let db.js finish opening
}

module.exports = { runFestive };
