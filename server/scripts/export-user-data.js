#!/usr/bin/env node
/**
 * export-user-data.js
 *
 * A GDPR access / portability export for one athlete (privacy policy section 9): everything
 * stored with their id, as JSON, plus the photos they uploaded, in one zip. Read-only.
 *
 * Left out on purpose: passwords, login and OAuth tokens, push tokens and reset codes. Those are
 * keys, not information about the athlete, and must never leave the server; the export says
 * which services are connected instead.
 *
 * Usage (from server/):
 *   node scripts/export-user-data.js --user 43
 * Writes server/exports/rooka-data-<id>-<date>.zip (server/exports is not served and is in
 * .gitignore). Send it to the account's own email address, then delete it.
 */
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const db = require("../services/db");
const { TABLES_WITH_USER_ID } = require("../services/accountDeletion");

const args = process.argv.slice(2);
const userArg = args[args.indexOf("--user") + 1];

// Credentials: reported as "connected", never exported.
const CREDENTIAL_TABLES = new Set([
  "strava_tokens", "suunto_tokens", "garmin_tokens", "garmin_oauth_pending", "trainerday_tokens",
  "password_resets", "push_tokens", "push_subscriptions",
]);
const SECRET_COLUMN = /password|token|secret|refresh|_hash$/i;

// Same folders and prefixes as the account deletion sweeps.
const UPLOADS = [
  ["public/uploads/profiles", "profile_"],
  ["public/uploads/coaches", "coach_"],
  ["public/uploads/milestones", "milestone_"],
  ["secure_uploads/physique", "physique_"],
  ["secure_uploads/chat_images", "img_"],
  ["routes/secure_uploads/chat_images", "img_"],
  ["secure_uploads/feedback", "fb_"],
];

const all = (sql, p = []) => new Promise((resolve) => db.all(sql, p, (e, r) => resolve(e ? { error: e.message } : r || [])));
const withoutSecrets = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !SECRET_COLUMN.test(k)));
const parseJsonColumns = (row) => {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === "string" && /^[[{]/.test(v.trim())) {
      try {
        out[k] = JSON.parse(v);
        continue;
      } catch (_) {}
    }
    out[k] = v;
  }
  return out;
};

(async () => {
  if (!userArg || !/^\d+$/.test(userArg)) {
    console.log("Usage: node scripts/export-user-data.js --user <id>");
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 300)); // let db.js finish opening
  const userId = Number(userArg);
  const [user] = await all(`SELECT * FROM users WHERE id = ?`, [userId]);
  if (!user || user.error) {
    console.log(`No athlete with id ${userId}.`);
    process.exit(1);
  }

  const date = new Date().toISOString().slice(0, 10);
  const name = `rooka-data-${userId}-${date}`;
  const exportsDir = path.join(__dirname, "..", "exports");
  const dir = path.join(exportsDir, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });

  const write = (file, data) => fs.writeFileSync(path.join(dir, "data", file), JSON.stringify(data, null, 2));
  const counts = {};

  write("account.json", parseJsonColumns(withoutSecrets(user)));
  counts.account = 1;

  const connected = {};
  for (const table of TABLES_WITH_USER_ID) {
    const rows = await all(`SELECT * FROM ${table} WHERE user_id = ?`, [userId]);
    if (rows.error) continue; // table doesn't exist on this database
    if (CREDENTIAL_TABLES.has(table)) {
      if (rows.length) connected[table.replace(/_tokens$|_subscriptions$|_resets$|_oauth_pending$/, "")] = true;
      continue;
    }
    if (!rows.length) continue;
    write(`${table}.json`, rows.map((r) => parseJsonColumns(withoutSecrets(r))));
    counts[table] = rows.length;
  }
  if (user.strava_refresh_token) connected.strava = true;
  write("connected_services.json", connected);

  // Rows shared with another athlete: only this athlete's side of them.
  for (const [file, sql, params] of [
    ["connections.json", `SELECT * FROM connections WHERE user_id = ? OR friend_id = ?`, [userId, userId]],
    ["event_invitations.json", `SELECT * FROM event_invitations WHERE inviter_id = ? OR invitee_id = ?`, [userId, userId]],
  ]) {
    const rows = await all(sql, params);
    if (!rows.error && rows.length) {
      write(file, rows.map(withoutSecrets));
      counts[file.replace(".json", "")] = rows.length;
    }
  }

  let photos = 0;
  for (const [rel, prefix] of UPLOADS) {
    const src = path.join(__dirname, "..", rel);
    let names = [];
    try {
      names = fs.readdirSync(src).filter((n) => n.startsWith(`${prefix}${userId}_`));
    } catch (_) {
      continue;
    }
    if (!names.length) continue;
    const dest = path.join(dir, "photos", path.basename(rel));
    fs.mkdirSync(dest, { recursive: true });
    for (const n of names) fs.copyFileSync(path.join(src, n), path.join(dest, n));
    photos += names.length;
  }

  fs.writeFileSync(
    path.join(dir, "README.txt"),
    [
      `Your rooka data (account ${userId}), exported on ${date}.`,
      "",
      "data/      Everything rooka stores about you, one JSON file per kind of data",
      "           (account.json is your profile and settings, activities.json your workouts,",
      "           micro_plan.json your training plan, chat_history.json your coach chat, ...).",
      "photos/    The photos you uploaded (profile, coach chat, physique), if any.",
      "",
      "Passwords and the login keys of connected services are not included: they are",
      "access keys, not information about you. connected_services.json lists which",
      "services were connected.",
      "",
      "Questions: privacy@rooka.io",
    ].join("\n"),
  );

  const zipPath = path.join(exportsDir, `${name}.zip`);
  fs.rmSync(zipPath, { force: true });
  try {
    execFileSync("zip", ["-rq", zipPath, name], { cwd: exportsDir });
  } catch (_) {
    execFileSync("python3", ["-m", "zipfile", "-c", zipPath, name], { cwd: exportsDir });
  }
  fs.rmSync(dir, { recursive: true, force: true });

  const sizeMb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
  console.log(`Athlete: #${userId} ${user.username}  email: ${user.email || "(none on file)"}  language: ${user.language || "en"}`);
  console.log(`Exported: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}; ${photos} photos.`);
  console.log(`Connected services (keys left out): ${Object.keys(connected).join(", ") || "none"}`);
  console.log(`\n✅ ${zipPath} (${sizeMb} MB)`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
