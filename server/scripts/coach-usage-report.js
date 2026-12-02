#!/usr/bin/env node
/**
 * coach-usage-report.js
 *
 * How athletes use the coach chat and where they get stuck, without reading what they wrote.
 * Read-only. Uses only timing, counts, message length, whether a photo was attached, the type
 * of rooka's own messages and rooka's own fixed replies (the daily-limit message). Never the
 * text an athlete typed: the privacy policy promises usage statistics never record "what you
 * type or say". Athletes who turned off "Share usage statistics", test accounts and deleted
 * accounts are left out.
 *
 * Usage (from server/):
 *   node scripts/coach-usage-report.js              # last 30 days
 *   node scripts/coach-usage-report.js --days 14
 *   node scripts/coach-usage-report.js --include-admin   # also your own admin account
 *
 * Stuck signals:
 *   unanswered     a message with no coach reply before the athlete's next message or within
 *                  5 minutes (the AI failed or timed out; the athlete saw an error)
 *   retried        an unanswered message followed by another one within 10 minutes
 *   double-send    two messages within 90 seconds with no reply in between (impatient, or
 *                  thought the first one didn't go through)
 *   huh?           a short message (25 characters or less) within 60 seconds of a coach reply:
 *                  often "?", "what?", "that's not what I asked"
 *   slow reply     the coach took more than 60 seconds to answer
 *   limit hit      the daily coach-message limit was reached; "kept trying" counts messages
 *                  sent after that on the same day
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const db = require("../services/db");
const { messages: SERVER_MESSAGES } = require("../locales/serverMessages");
const PT = require("../locales/serverMessages.pt");

const args = process.argv.slice(2);
const DAYS = Number(args[args.indexOf("--days") + 1]) || 30;
// Admin accounts (you, testing) are left out unless asked for: they'd skew what athletes do.
const INCLUDE_ADMIN = args.includes("--include-admin");

const UNANSWERED_MS = 5 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const DOUBLE_SEND_MS = 90 * 1000;
const HUH_MS = 60 * 1000;
const HUH_MAX_CHARS = 25;
const SLOW_REPLY_MS = 60 * 1000;
const REPLY_WINDOW_MS = 10 * 60 * 1000; // a coach message this soon after the athlete's is a reply
const SESSION_GAP_MS = 30 * 60 * 1000;

const all = (sql, p = []) => new Promise((resolve, reject) => db.all(sql, p, (e, r) => (e ? reject(e) : resolve(r || []))));

// rooka's own daily-limit replies, in every language (our text, not the athlete's).
const LIMIT_TEXTS = new Set(
  [
    ...Object.values(SERVER_MESSAGES.chat.tokenLimit),
    ...Object.values(SERVER_MESSAGES.chat.tokenLimitPaid),
    PT["chat.tokenLimit"],
    PT["chat.tokenLimitPaid"],
  ].filter(Boolean),
);

const ts = (s) => Date.parse(String(s).replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s)) ? "" : "Z"));
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "-");
const secs = (ms) => (ms == null ? "-" : ms < 60000 ? `${Math.round(ms / 1000)}s` : `${(ms / 60000).toFixed(1)} min`);
const amsHour = (ms) => Number(new Date(ms).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", hour12: false }));
const amsDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });

function payloadType(json) {
  if (!json) return null;
  try {
    const p = JSON.parse(json);
    return (p && p.type) || "other";
  } catch (_) {
    return "other";
  }
}

(async () => {
  await new Promise((r) => setTimeout(r, 300)); // let db.js finish opening
  const since = new Date(Date.now() - DAYS * 86400000).toISOString().slice(0, 19).replace("T", " ");

  const adminFilter = INCLUDE_ADMIN ? "" : ` AND COALESCE(subscription_tier, '') != 'admin' AND COALESCE(role, '') != 'admin'`;
  const users = await all(
    `SELECT id, subscription_tier, language FROM users
      WHERE deleted_at IS NULL AND COALESCE(usage_stats_enabled, 1) = 1 AND COALESCE(is_test_account, 0) = 0${adminFilter}`,
  ).catch(() => all(`SELECT id, subscription_tier, language FROM users WHERE deleted_at IS NULL AND COALESCE(usage_stats_enabled, 1) = 1${adminFilter}`));
  const userIds = new Set(users.map((u) => u.id));
  const byId = new Map(users.map((u) => [u.id, u]));

  // Only metadata leaves the database: for athlete messages the length and whether a photo came with it.
  const rows = await all(
    `SELECT user_id, role, timestamp, payload_json,
            length(COALESCE(content, '')) AS len,
            CASE WHEN image_path IS NOT NULL AND image_path != '' THEN 1 ELSE 0 END AS has_image,
            CASE WHEN role = 'coach' THEN content END AS coach_text
       FROM chat_history WHERE timestamp >= ? ORDER BY user_id, timestamp, id`,
    [since],
  );

  const perUser = new Map();
  const stuckMoments = [];
  const hours = Array(24).fill(0);
  const replyTimes = [];
  const totals = {
    msgs: 0, photos: 0, sessions: 0, unanswered: 0, retried: 0, doubleSend: 0, huh: 0, slow: 0,
    limitHits: 0, keptTrying: 0, planChanges: 0, proactive: 0, answeredProactive: 0, leftHanging: 0,
  };
  const proactiveByType = {};
  const proactiveList = []; // { uid, t, kind } for the push-open section
  const chatPlanChanges = []; // { day, days: [{ date, sport }] } from the coach's created_workout messages

  const grouped = new Map();
  for (const r of rows) {
    if (!userIds.has(r.user_id)) continue;
    if (!grouped.has(r.user_id)) grouped.set(r.user_id, []);
    grouped.get(r.user_id).push({ ...r, t: ts(r.timestamp), type: payloadType(r.payload_json) });
  }

  for (const [uid, msgs] of grouped) {
    const u = {
      msgs: 0, photos: 0, sessions: 0, unanswered: 0, retried: 0, doubleSend: 0, huh: 0, slow: 0,
      limitHits: 0, keptTrying: 0, planChanges: 0, days: new Set(),
    };
    let lastUserT = null;
    let lastCoachReplyT = null;
    let limitDay = null;

    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === "user") {
        u.msgs++;
        u.days.add(amsDay(m.t));
        hours[amsHour(m.t)]++;
        if (m.has_image) u.photos++;
        if (lastUserT == null || m.t - lastUserT > SESSION_GAP_MS) u.sessions++;
        if (limitDay === amsDay(m.t)) u.keptTrying++;

        // The next coach message after this one, and the next athlete message.
        const nextCoach = msgs.slice(i + 1).find((x) => x.role === "coach");
        const nextUser = msgs.slice(i + 1).find((x) => x.role === "user");
        const answered = nextCoach && nextCoach.t - m.t <= UNANSWERED_MS && (!nextUser || nextCoach.t <= nextUser.t);
        if (!answered) {
          u.unanswered++;
          const retried = nextUser && nextUser.t - m.t <= RETRY_MS;
          if (retried) u.retried++;
          stuckMoments.push({ uid, t: m.t, what: retried ? "no reply, athlete tried again" : "no reply", photo: !!m.has_image });
        } else {
          replyTimes.push(nextCoach.t - m.t);
          if (nextCoach.t - m.t > SLOW_REPLY_MS) {
            u.slow++;
            stuckMoments.push({ uid, t: m.t, what: `slow reply (${secs(nextCoach.t - m.t)})`, photo: !!m.has_image });
          }
        }
        if (lastUserT != null && m.t - lastUserT <= DOUBLE_SEND_MS) {
          const replyBetween = msgs.slice(0, i).some((x) => x.role === "coach" && x.t > lastUserT && x.t <= m.t);
          if (!replyBetween) u.doubleSend++;
        }
        if (lastCoachReplyT != null && m.t - lastCoachReplyT <= HUH_MS && m.len <= HUH_MAX_CHARS && !m.has_image) {
          u.huh++;
          stuckMoments.push({ uid, t: m.t, what: `short follow-up ${secs(m.t - lastCoachReplyT)} after a reply (${m.len} chars)`, photo: false });
        }
        lastUserT = m.t;
      } else {
        const isLimit = m.coach_text && LIMIT_TEXTS.has(m.coach_text.trim());
        if (isLimit) {
          u.limitHits++;
          limitDay = amsDay(m.t);
        }
        if (m.type === "created_workout") {
          u.planChanges++;
          // Only dates and sports of the coach's new plan, never its text.
          try {
            const days = (JSON.parse(m.payload_json).workouts || []).map((w) => ({ date: String(w.date || "").slice(0, 10), sport: String(w.sport || "") }));
            if (days.length) chatPlanChanges.push({ day: amsDay(m.t), days });
          } catch (_) {}
        }
        const prevUser = [...msgs.slice(0, i)].reverse().find((x) => x.role === "user");
        // Replies often come as two bubbles, or a reply plus a workout card: all of them are replies.
        const isReply = prevUser && m.t - prevUser.t <= REPLY_WINDOW_MS;
        if (isReply) {
          lastCoachReplyT = m.t;
        } else if (!isLimit) {
          totals.proactive++;
          const kind = m.type || "coach note (workout review, check-in)";
          proactiveByType[kind] = proactiveByType[kind] || { sent: 0, answered: 0 };
          proactiveByType[kind].sent++;
          proactiveList.push({ uid, t: m.t, kind });
          const answer = msgs.slice(i + 1).find((x) => x.role === "user");
          if (answer && answer.t - m.t <= 2 * 3600 * 1000) {
            totals.answeredProactive++;
            proactiveByType[kind].answered++;
          }
        }
      }
    }
    const last = msgs[msgs.length - 1];
    if (last && last.role === "user") totals.leftHanging++;
    for (const k of Object.keys(u)) if (typeof u[k] === "number") totals[k] += u[k];
    perUser.set(uid, u);
  }

  const chatting = [...perUser.entries()].filter(([, u]) => u.msgs > 0);
  const line = (label, value, note = "") => console.log(`  ${label.padEnd(40)} ${String(value).padStart(8)}  ${note}`);

  console.log(`\nCoach chat usage, last ${DAYS} days (${users.length} athletes with usage statistics on${INCLUDE_ADMIN ? ", admins included" : ", admins left out"})\n`);
  console.log("Volume");
  line("Athletes who messaged the coach", chatting.length, pct(chatting.length, users.length) + " of athletes");
  line("Messages sent", totals.msgs);
  line("Messages per athlete (median)", median(chatting.map(([, u]) => u.msgs)) ?? "-");
  line("Days with a chat per athlete (median)", median(chatting.map(([, u]) => u.days.size)) ?? "-");
  line("Chat sessions", totals.sessions, "a new session after 30 min of silence");
  line("Messages per session (median)", median(chatting.map(([, u]) => u.msgs / Math.max(1, u.sessions))) != null ? (median(chatting.map(([, u]) => u.msgs / Math.max(1, u.sessions)))).toFixed(1) : "-");
  line("Messages with a photo", totals.photos, pct(totals.photos, totals.msgs));
  line("Coach reply time (median)", secs(median(replyTimes)));
  line("Plan changes made from chat", totals.planChanges);

  console.log("\nStuck signals");
  line("No reply (error or timeout)", totals.unanswered, pct(totals.unanswered, totals.msgs) + " of messages");
  line("  ...and the athlete tried again", totals.retried);
  line("Slow replies (over 60s)", totals.slow, pct(totals.slow, totals.msgs));
  line("Double-sends (no reply between)", totals.doubleSend);
  line('"Huh?" follow-ups', totals.huh, "short message within 60s of a reply");
  line("Daily limit hit", totals.limitHits);
  line("  ...messages sent after the limit", totals.keptTrying);
  line("Chats ending on an unanswered msg", totals.leftHanging, "athlete's message was the last word");

  console.log("\nCoach messages rooka sent on its own, and how often athletes answered within 2 hours");
  for (const [kind, v] of Object.entries(proactiveByType).sort((a, b) => b[1].sent - a[1].sent)) {
    line(kind, v.sent, `answered ${pct(v.answered, v.sent)}`);
  }

  // Push opens. Morning messages and workout reviews both go out as push type "coach", so the
  // app can't tell them apart when it logs push_opened. Instead each open is matched to the
  // latest message rooka sent that athlete on its own in the OPEN_MATCH_MS before it. Counted
  // only for athletes with a push device now, and only from their first analytics event on
  // (older app versions send no events).
  const OPEN_MATCH_MS = 12 * 3600 * 1000;
  const events = await all(
    `SELECT user_id, name, props_json, created_at FROM app_events
      WHERE name IN ('push_opened', 'app_opened') AND created_at >= ? ORDER BY user_id, created_at`,
    [since],
  ).catch(() => []);
  const firstEvent = new Map(
    (await all(`SELECT user_id, MIN(created_at) AS first FROM app_events WHERE user_id IS NOT NULL GROUP BY user_id`).catch(() => []))
      .map((r) => [r.user_id, ts(r.first)]),
  );
  const withPush = new Set((await all(`SELECT DISTINCT user_id FROM push_tokens`).catch(() => [])).map((r) => r.user_id));
  const evByUser = new Map();
  for (const e of events) {
    if (!userIds.has(e.user_id)) continue;
    if (!evByUser.has(e.user_id)) evByUser.set(e.user_id, []);
    let type = null;
    try { type = JSON.parse(e.props_json || "{}").type || null; } catch (_) {}
    evByUser.get(e.user_id).push({ name: e.name, type, t: ts(e.created_at) });
  }
  const pushStats = {};
  let unmatchedOpens = 0;
  const tracked = proactiveList.filter((p) => withPush.has(p.uid) && firstEvent.has(p.uid) && p.t >= firstEvent.get(p.uid));
  for (const p of tracked) {
    pushStats[p.kind] = pushStats[p.kind] || { sent: 0, tapped: 0, appOpened: 0, athletes: new Set() };
    pushStats[p.kind].sent++;
    pushStats[p.kind].athletes.add(p.uid);
  }
  for (const [uid, evs] of evByUser) {
    const mine = tracked.filter((p) => p.uid === uid);
    const tapped = new Set();
    const opened = new Set();
    for (const e of evs) {
      const before = mine.filter((p) => p.t <= e.t && e.t - p.t <= OPEN_MATCH_MS);
      const latest = before[before.length - 1];
      if (e.name === "push_opened" && (e.type === "coach" || e.type === "plan")) {
        if (latest) tapped.add(latest);
        else unmatchedOpens++;
      }
      // Any app open after a message counts as "opened the app" for every message still waiting.
      for (const p of before) opened.add(p);
    }
    for (const p of tapped) pushStats[p.kind].tapped++;
    for (const p of opened) pushStats[p.kind].appOpened++;
  }

  console.log(`\nPush opens (athletes with a push device and an app that sends usage statistics)`);
  console.log("  tapped = opened the app by tapping the push; app opened = opened the app any way within 12h");
  console.log(`  ${"".padEnd(40)} ${"sent".padStart(8)}  ${"athletes".padStart(8)}  ${"tapped".padStart(8)}  ${"app opened".padStart(10)}`);
  for (const [kind, v] of Object.entries(pushStats).sort((a, b) => b[1].sent - a[1].sent)) {
    console.log(
      `  ${kind.padEnd(40)} ${String(v.sent).padStart(8)}  ${String(v.athletes.size).padStart(8)}  ${pct(v.tapped, v.sent).padStart(8)}  ${pct(v.appOpened, v.sent).padStart(10)}`,
    );
  }
  if (!tracked.length) console.log("  no data yet");
  if (unmatchedOpens) line("Coach push taps with no message to match", unmatchedOpens, "replies that arrived later, plan pushes");

  // What the chat changes in the plan. The coach's new plan per change is in its chat message;
  // what the day looked like before is only kept since 2 Dec 2026 (plan_changes, planChanges.js).
  const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
  const whenLabel = (lead) => (lead <= 0 ? "today" : lead === 1 ? "tomorrow" : lead <= 6 ? "later this week" : "a week or more ahead");
  const tally = (obj, key) => (obj[key] = (obj[key] || 0) + 1);
  const when = {};
  const size = {};
  let toRest = 0;
  for (const c of chatPlanChanges) {
    const dates = [...new Set(c.days.map((d) => d.date))].sort();
    tally(when, whenLabel(dayDiff(c.day, dates[0])));
    tally(size, dates.length === 1 ? "1 day" : dates.length <= 3 ? "2-3 days" : "4 or more days");
    if (c.days.some((d) => /^(rest|recovery)$/i.test(d.sport.trim()))) toRest++;
  }
  console.log(`\nPlan changes from the chat (${chatPlanChanges.length})`);
  const show = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => line(`  ${k}`, v, pct(v, chatPlanChanges.length)));
  console.log("  First changed day:");
  show(when);
  console.log("  Days changed at once:");
  show(size);
  line("  Includes a day turned into rest", toRest, pct(toRest, chatPlanChanges.length));

  const { classify } = require("../services/planChanges");
  const recorded = (await all(`SELECT user_id, change_day, before_json, after_json FROM plan_changes WHERE created_at >= ?`, [since]).catch(() => []))
    .filter((r) => userIds.has(r.user_id));
  console.log(`\n  What was changed (recorded since 2 Dec 2026: ${recorded.length} changes; one change can do several things)`);
  const kinds = {};
  for (const r of recorded) {
    try {
      classify(r.change_day, JSON.parse(r.before_json), JSON.parse(r.after_json)).kinds.forEach((k) => tally(kinds, k));
    } catch (_) {}
  }
  Object.entries(kinds).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => line(`  ${k}`, v, pct(v, recorded.length)));
  if (!recorded.length) console.log("    none yet");

  console.log("\nWhen athletes message the coach (Amsterdam time)");
  const max = Math.max(1, ...hours);
  hours.forEach((n, h) => n && console.log(`  ${String(h).padStart(2, "0")}:00  ${"█".repeat(Math.ceil((30 * n) / max))} ${n}`));

  console.log("\nPer athlete (ids as in the admin table)");
  console.log("  id    tier        lang  msgs  sess  photo  no-reply  retry  double  huh?  slow  limit  plan");
  for (const [uid, u] of chatting.sort((a, b) => b[1].msgs - a[1].msgs)) {
    const usr = byId.get(uid) || {};
    console.log(
      `  ${String(uid).padEnd(5)} ${String(usr.subscription_tier || "free").padEnd(11)} ${String(usr.language || "en").padEnd(5)}` +
        ` ${String(u.msgs).padStart(4)}  ${String(u.sessions).padStart(4)}  ${String(u.photos).padStart(5)}  ${String(u.unanswered).padStart(8)}` +
        `  ${String(u.retried).padStart(5)}  ${String(u.doubleSend).padStart(6)}  ${String(u.huh).padStart(4)}  ${String(u.slow).padStart(4)}` +
        `  ${String(u.limitHits).padStart(5)}  ${String(u.planChanges).padStart(4)}`,
    );
  }

  console.log("\nStuck moments, newest first (to match against the server log; no message text)");
  stuckMoments
    .sort((a, b) => b.t - a.t)
    .slice(0, 25)
    .forEach((s) => console.log(`  ${new Date(s.t).toISOString().slice(0, 16).replace("T", " ")} UTC  user ${String(s.uid).padEnd(4)} ${s.what}${s.photo ? " (with photo)" : ""}`));
  if (!stuckMoments.length) console.log("  none");
  console.log("");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
