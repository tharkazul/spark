#!/usr/bin/env node
/**
 * year-review.js
 *
 * Checks the "year with rooka" images before the coach sends them on 31 December at 20:00
 * (services/yearReview.js). Makes everyone's image with today's numbers and sends nothing.
 *
 * Usage (from server/):
 *   node scripts/year-review.js                    # all images, plus an overview page
 *   node scripts/year-review.js --user 42          # one athlete
 *   node scripts/year-review.js --user 42 --send   # to that athlete's own chat now, as a test
 *
 * The images land in server/exports/year-review-2026 (not in git). They hold athletes' names and
 * training data: delete the folder when you're done.
 *
 * The real sending needs YEAR_REVIEW_LIVE=1 in server/.env and a restart.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const review = require("../services/yearReview");
const { renderCard } = require("../services/yearReviewImage");

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

async function runCheck({ userArg = null, send = false, outDir = path.join(__dirname, "../exports/year-review-2026"), pushFn, log = console.log } = {}) {
  if (send && !userArg) throw new Error("--send needs --user: everyone else gets it from the server on 31 December.");
  let filter = {};
  if (userArg) {
    const byId = /^\d+$/.test(userArg);
    filter = { where: byId ? "u.id = ?" : "u.username = ?", params: [byId ? Number(userArg) : userArg], includeTest: true };
  }
  const users = await review.recipients(filter);
  if (userArg && !users.length) throw new Error(`No active athlete found for "${userArg}".`);

  if (send) {
    const sent = await review.sendTest(users[0], { pushFn });
    log(sent ? `✅ Sent to ${users[0].username} as a test.` : `Nothing to show for ${users[0].username}: no workouts and no messages.`);
    return { made: 0, nothing: 0, failed: 0, sent };
  }

  fs.mkdirSync(outDir, { recursive: true });
  const cells = [];
  const result = { made: 0, nothing: 0, failed: 0, sent: false };
  for (const user of users) {
    try {
      const stats = await review.collectStats(user);
      if (!review.hasSomethingToShow(stats)) {
        result.nothing += 1;
        continue;
      }
      const file = `${user.id}.png`;
      fs.writeFileSync(path.join(outDir, file), await renderCard(review.buildCard(user, stats)));
      result.made += 1;
      log(`#${user.id} ${user.username} (${user.language || "en"}): ${stats.activities} activities, ${Math.round(stats.km)} km, ${Math.round(stats.minutes / 60)} h, ${stats.plansFinished} planned, ${stats.analysed} analysed, ${stats.messages} messages`);
      cells.push(`<figure><img loading="lazy" src="${file}"><figcaption>#${user.id} ${esc(user.username)}</figcaption></figure>`);
    } catch (e) {
      result.failed += 1;
      log(`❌ #${user.id} ${user.username}: ${e.message}`);
    }
  }
  fs.writeFileSync(
    path.join(outDir, "index.html"),
    `<!doctype html><meta charset="utf-8"><title>Year review</title><style>body{font-family:sans-serif;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px}figure{margin:0}img{width:100%}</style>${cells.join("")}`,
  );
  log(`\n🔍 ${result.made} image(s) in ${outDir} (open index.html). ${result.nothing} athlete(s) without workouts or messages get nothing. ${result.failed} failed.`);
  log(`Nothing was sent. Sending on 31 December is ${review.isLive() ? "ON" : "OFF (YEAR_REVIEW_LIVE=1 is missing in server/.env)"}.`);
  return result;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--user");
  const userArg = i >= 0 ? args[i + 1] : null;
  if (i >= 0 && (!userArg || userArg.startsWith("--"))) {
    console.error("Missing value after --user");
    process.exit(1);
  }
  // db.js creates its tables on load; wait for those before the first query.
  require("../services/db").serialize(() => {
    runCheck({ userArg, send: args.includes("--send") })
      .then((r) => process.exit(r.failed ? 1 : 0))
      .catch((e) => {
        console.error(`❌ ${e.message}`);
        process.exit(1);
      });
  });
}

module.exports = { runCheck };
