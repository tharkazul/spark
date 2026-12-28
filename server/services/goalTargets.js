// The fitness (CTL) a race goal aims for follows from its distance, never from its name:
// "Amsterdam Marathon" can be someone's half. The coach reads this number in its goal context.
const db = require("./db");
const { EVENT_TYPES, detectEventType } = require("./seasonPlan");

const DEFAULT_TARGET_CTL = 70;
const TARGET_CTL = {
  "5k": 35,
  "10k": 50,
  half: 70,
  marathon: 90,
  sprint_tri: 35,
  olympic_tri: 50,
  "70.3": 95,
  ironman: 130,
  hyrox: 70,
  other: 70,
};

const targetCtlFor = (eventType) => TARGET_CTL[eventType] || DEFAULT_TARGET_CTL;

const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r || []))));
const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, function (e) { return e ? no(e) : ok(this); }));

/**
 * Brings goals saved before this in line, at every start. Each of the two fixes only touches rows
 * that are wrong. "Media maratón" and "meia maratona" were stored as a full marathon; that one runs
 * once per database, so a distance an athlete picks later is never overruled.
 */
async function correctSavedGoals() {
  await run(`CREATE TABLE IF NOT EXISTS one_time_fixes (name TEXT PRIMARY KEY, done_at TEXT)`);
  const [done] = await all(`SELECT 1 AS ok FROM one_time_fixes WHERE name = 'media_maraton_is_half'`);
  const goals = await all(
    `SELECT id, name, event_type, target_ctl FROM milestones WHERE goal_type = 'race' OR goal_type IS NULL`
  );
  let distances = 0;
  let targets = 0;
  for (const g of goals) {
    const saved = Object.hasOwn(EVENT_TYPES, g.event_type || "") ? g.event_type : null;
    let type = saved || detectEventType(g.name);
    if (!done && saved === "marathon" && /\b(media|meia)[\s-]*mara/i.test(g.name || "")) {
      type = "half";
      await run(`UPDATE milestones SET event_type = 'half' WHERE id = ?`, [g.id]);
      distances += 1;
    }
    if (g.target_ctl !== targetCtlFor(type)) {
      await run(`UPDATE milestones SET target_ctl = ? WHERE id = ?`, [targetCtlFor(type), g.id]);
      targets += 1;
    }
  }
  if (!done) await run(`INSERT OR IGNORE INTO one_time_fixes (name, done_at) VALUES ('media_maraton_is_half', datetime('now'))`);
  if (distances || targets) console.log(`[Goals] corrected ${targets} fitness target(s) and ${distances} distance(s)`);
  return { distances, targets };
}

module.exports = { targetCtlFor, correctSavedGoals };
