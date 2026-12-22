#!/usr/bin/env node
/**
 * How many athletes depend on Strava for their workouts?
 *
 * Strictly read-only: the database is opened read-only and services/db.js is not loaded
 * (it runs migrations). Prints totals only, no names or ids.
 *
 * Every athlete with Strava connected lands in exactly one group:
 *   only_strava     nothing else that brings in workouts is connected
 *   strava_carries  something else is connected, but lately workouts came only from Strava
 *   covered         another source brought in a workout lately, so little changes without Strava
 *   quiet           something else is connected, and no workouts came in lately at all
 *
 * Test accounts, admins and deleted accounts are left out of the groups.
 *
 * Usage (from server/, on the server for the real numbers):
 *   node scripts/count-strava-only.js [--days=60]
 */
const fs = require("fs");
const path = require("path");
const sqlite3 = require("sqlite3");

const STRAVA_CONNECTED = `((u.strava_refresh_token IS NOT NULL AND u.strava_refresh_token != '')
  OR EXISTS (SELECT 1 FROM strava_tokens st WHERE st.user_id = u.id))`;
const REAL_ATHLETE = `u.deleted_at IS NULL AND COALESCE(u.is_test_account, 0) = 0 AND COALESCE(u.role, 'user') != 'admin'`;
// Merged workouts keep the id of every source, so a Strava + Garmin run counts for both.
const recentFrom = (cond) => `EXISTS (SELECT 1 FROM activities a WHERE a.user_id = u.id AND (${cond})
  AND julianday(a.start_date) >= julianday('now', '-' || ? || ' days'))`;
const OTHER_SOURCE = `a.garmin_activity_id IS NOT NULL OR a.suunto_workout_id IS NOT NULL OR a.healthkit_workout_id IS NOT NULL`;
const onPlatform = (p) => `(u.app_platform = '${p}'
  OR EXISTS (SELECT 1 FROM push_tokens pt WHERE pt.user_id = u.id AND pt.device_type = '${p}'))`;

function groupOf(a) {
  if (!a.other_connected) return "only_strava";
  if (a.other_recent) return "covered";
  return a.strava_recent ? "strava_carries" : "quiet";
}

async function countStravaOnly(db, days = 60) {
  const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows))));

  const athletes = await all(
    `SELECT u.subscription_tier AS tier,
            CASE WHEN COALESCE(u.apple_health_connected, 0) = 1
                   OR EXISTS (SELECT 1 FROM garmin_tokens g WHERE g.user_id = u.id)
                   OR EXISTS (SELECT 1 FROM suunto_tokens s WHERE s.user_id = u.id)
                   OR EXISTS (SELECT 1 FROM activities a WHERE a.user_id = u.id AND a.healthkit_workout_id IS NOT NULL)
                 THEN 1 ELSE 0 END AS other_connected,
            ${recentFrom("a.strava_activity_id IS NOT NULL")} AS strava_recent,
            ${recentFrom(OTHER_SOURCE)} AS other_recent,
            COALESCE(julianday(u.last_active_at) >= julianday('now', '-30 days'), 0) AS opened_app,
            ${onPlatform("ios")} AS ios,
            ${onPlatform("android")} AS android,
            (SELECT COUNT(*) FROM activities a WHERE a.user_id = u.id AND COALESCE(a.is_hidden, 0) = 0
               AND a.strava_activity_id IS NOT NULL AND NOT (${OTHER_SOURCE})) AS strava_workouts
       FROM users u WHERE ${REAL_ATHLETE} AND ${STRAVA_CONNECTED}`,
    [days, days],
  );

  const groups = {};
  for (const key of ["only_strava", "strava_carries", "covered", "quiet"]) {
    const g = athletes.filter((a) => groupOf(a) === key);
    const n = (test) => g.filter(test).length;
    groups[key] = {
      athletes: g.length,
      training: n((a) => a.strava_recent),
      openedApp: n((a) => a.opened_app),
      paying: n((a) => a.tier && a.tier !== "free"),
      ios: n((a) => a.ios),
      android: n((a) => a.android && !a.ios),
      unknownPhone: n((a) => !a.ios && !a.android),
      stravaWorkouts: g.reduce((sum, a) => sum + a.strava_workouts, 0),
    };
  }

  const [totals] = await all(
    `SELECT COUNT(*) AS connections,
            (SELECT COUNT(*) FROM users u WHERE ${REAL_ATHLETE}) AS realAthletes,
            (SELECT COUNT(*) FROM users u WHERE NOT ${STRAVA_CONNECTED}
               AND EXISTS (SELECT 1 FROM activities a WHERE a.user_id = u.id AND a.strava_activity_id IS NOT NULL)) AS leftBehind
       FROM users u WHERE ${STRAVA_CONNECTED}`,
  );
  return { days, stravaAthletes: athletes.length, ...totals, groups };
}

function report(r) {
  const pct = (n) => (r.stravaAthletes ? ` (${Math.round((n / r.stravaAthletes) * 100)}%)` : "");
  const group = (title, g) => [
    `${title}: ${g.athletes}${pct(g.athletes)}`,
    `    Strava workout in the last ${r.days} days: ${g.training}   opened rooka in the last 30 days: ${g.openedApp}   not on the free plan: ${g.paying}`,
    `    iPhone: ${g.ios}   Android: ${g.android}   phone unknown: ${g.unknownPhone}   workouts that exist only through Strava: ${g.stravaWorkouts}`,
    "",
  ];
  return [
    `Athletes: ${r.realAthletes}, of which ${r.stravaAthletes} have Strava connected (test accounts, admins and deleted accounts left out)`,
    `All Strava connections, those accounts included: ${r.connections}`,
    "",
    ...group("1. ONLY STRAVA, nothing else connected", r.groups.only_strava),
    ...group(`2. Something else connected, but in the last ${r.days} days workouts came only from Strava`, r.groups.strava_carries),
    ...group("3. Covered: another source also brings in workouts", r.groups.covered),
    ...group(`4. Something else connected, no workouts in the last ${r.days} days`, r.groups.quiet),
    `Would lose their workouts without Strava (1 + 2): ${r.groups.only_strava.athletes + r.groups.strava_carries.athletes}, of which ${r.groups.only_strava.training + r.groups.strava_carries.training} trained in the last ${r.days} days`,
    `Accounts without a Strava connection that still hold Strava workouts: ${r.leftBehind}`,
  ].join("\n");
}

if (require.main === module) {
  require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
  // Same file as services/db.js.
  const file = process.env.DB_PATH
    ? path.resolve(__dirname, "..", process.env.DB_PATH)
    : path.join(__dirname, "..", "rooka_native.db");
  const arg = process.argv.slice(2).find((a) => a.startsWith("--days="));
  const days = arg ? Number(arg.slice("--days=".length)) : 60;
  if (!Number.isInteger(days) || days < 1) {
    console.error("--days must be a whole number of days, for example --days=60");
    process.exit(1);
  }
  if (!fs.existsSync(file)) {
    console.error(`No database at ${file}`);
    process.exit(1);
  }
  const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY);
  db.configure("busyTimeout", 5000);
  console.log(`Database: ${path.basename(file)} (opened read-only)\n`);
  countStravaOnly(db, days)
    .then((r) => console.log(report(r)))
    .catch((e) => {
      console.error("Counting failed:", e.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}

module.exports = { countStravaOnly, report };
