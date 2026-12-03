/**
 * Proven training methods, run as blocks.
 *
 * Until Dec 2026 the planner picked interval sessions fresh every week, so nobody ever did
 * 6-8 weeks of one method, which is what makes a method like the Norwegian 4x4 work. Now each
 * athlete has one active block at a time (training_blocks), chosen from the season phase and the
 * race, and every weekly plan continues it. The athlete can switch in chat (set_method).
 *
 * Plain arithmetic, no AI: the AI only writes the sessions inside the block.
 * - Taper and race week have no block.
 * - Beginners (CTL < 15) do aerobic base whatever the phase.
 * - Time-limited athletes swap long threshold work for sprint intervals.
 * - A block never outlives its phase; a stub of under 2 weeks is folded into the block before it.
 * - An auto block that no longer fits the phase (race moved, new race) ends; the athlete's own
 *   choice runs its course.
 *
 * Gains are never promised: the coach explains why a method works, not "+9.5% VO2max".
 */
const db = require("./db");

const dbGet = (sql, p = []) => new Promise((res) => db.get(sql, p, (e, row) => res(e ? null : row || null)));
const dbAll = (sql, p = []) => new Promise((res) => db.all(sql, p, (e, rows) => res(e || !rows ? [] : rows)));
const dbRun = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { return e ? rej(e) : res(this); }));


// evidence: strong = several controlled studies; moderate = some studies, mostly trained
// athletes; practice = elite coaching practice with little formal research.
const METHODS = {
  aerobic_base: {
    name: "Aerobic base",
    trains: "the aerobic engine and durability",
    evidence: "moderate",
    source: "decades of endurance coaching; Seiler's work on easy volume",
    weeks: 6,
    session:
      "No hard intervals. Easy zone 2 sessions, the long session growing steadily, and 4-6 relaxed 20-second strides after one or two easy runs a week. Easy really means easy: able to talk in full sentences.",
    recovery: "The same, a little shorter.",
    explain:
      "Lots of easy training grows the heart, blood vessels and muscle machinery that every hard session later relies on, with little risk of injury or burnout.",
  },
  norwegian_4x4: {
    name: "Norwegian 4×4",
    trains: "VO2max",
    evidence: "strong",
    source: "Helgerud et al. 2007, repeated in many groups since",
    weeks: 6,
    session:
      "4 × 4 min at 90-95% of max heart rate (hard but steady; heart rate reaches zone 5 by the end of each rep), 3 min easy jog or spin between, 10-15 min warm-up and 5-10 min cool-down. Uphill or flat running, bike, or rower/ski erg. One a week; two when the athlete trains 5+ days a week and is fresh, never on consecutive days. Early weeks at the lower end of the effort, later weeks at the top.",
    recovery: "2 × 4 min instead of 4, same effort.",
    explain:
      "Four minutes is long enough for the heart to reach its maximum output and stay there, and four reps give about 16 minutes at that level: the strongest signal there is for a bigger VO2max.",
  },
  intervals_30_15: {
    name: "30/15 intervals",
    trains: "VO2max for trained athletes",
    evidence: "moderate",
    source: "Rønnestad et al. 2015 and 2020, trained cyclists",
    weeks: 6,
    session:
      "3 sets of 10-13 × (30 s hard / 15 s easy), 3 min easy between sets. Hard means the highest effort that can be held for the whole set (on the bike around 110-120% of FTP). Best on the bike; running works on a flat loop. One a week, two for athletes training 6+ days.",
    recovery: "2 sets instead of 3.",
    explain:
      "The short recoveries keep heart rate and oxygen uptake high for longer than long intervals do, at a higher power, so trained athletes get more time near their maximum.",
  },
  threshold: {
    name: "Threshold intervals",
    trains: "lactate threshold: holding a faster pace for longer",
    evidence: "practice",
    source: "Daniels' cruise intervals, standard in distance coaching",
    weeks: 6,
    session:
      "3-5 × 6-10 min comfortably hard (threshold: the effort you could hold for about an hour), 1-2 min easy between. Grow total time at threshold from about 20 to about 40 minutes over the block. One a week, two for athletes training 5+ days.",
    recovery: "Half the reps.",
    explain:
      "Repeated blocks just at threshold push the point where lactate builds up to a faster pace, which is what 10k-to-half-marathon racing runs on.",
  },
  norwegian_singles: {
    name: "Norwegian singles",
    trains: "threshold volume with low fatigue",
    evidence: "practice",
    source: "amateur version of the Ingebrigtsen/Bakken double-threshold method",
    weeks: 6,
    session:
      "2-3 sub-threshold sessions a week: 8-10 × 3 min, 5 × 6 min or 3 × 10 min just below threshold (controlled, top of zone 3, never straining), 60 s easy between. Everything else easy, plus one long run. No VO2max intervals in this block. Never two sub-threshold days in a row.",
    recovery: "2 sessions with fewer reps.",
    explain:
      "Staying just under threshold gives a lot of quality time with little fatigue, so it can be done several times a week. Lots of controlled quality builds a strong engine for long races.",
  },
  sprint_intervals: {
    name: "Sprint intervals",
    trains: "VO2max in very little time",
    evidence: "strong",
    source: "Gibala and colleagues; several meta-analyses",
    weeks: 4,
    session:
      "4-6 × 30 s all-out (bike, or uphill run), 4 min very easy between, 10 min warm-up. Start with 4 sprints and add one each week. Two a week, at least 2 days apart.",
    recovery: "3 sprints.",
    explain:
      "A few all-out efforts stress the heart and muscles enough to raise VO2max in a fraction of the time, which makes it the method for busy weeks.",
  },
  race_pace_long: {
    name: "Race-pace long runs",
    trains: "race-specific endurance and pacing",
    evidence: "practice",
    source: "standard marathon coaching (e.g. Pfitzinger)",
    weeks: 4,
    session:
      "Once a week the long run ends with 20-40 min at goal race pace, or holds 2-3 blocks of 10-20 min at race pace with easy running between. Practise race-day fuelling in it. One threshold or race-pace session midweek; the rest easy.",
    recovery: "The long run without race-pace segments.",
    explain: "Running goal pace on tired legs teaches the body and the head exactly what race day asks, including fuelling.",
  },
  bricks: {
    name: "Bricks",
    trains: "the bike-to-run transition",
    evidence: "practice",
    source: "standard triathlon coaching",
    weeks: 4,
    session:
      "Once or twice a week a ride followed straight away by a 10-30 min run. In the key brick, the last part of the ride and the first 10 minutes of the run are at race effort. Plan them as two entries on the same date (Bike, then Run).",
    recovery: "One short brick, easy.",
    explain: "The first minutes off the bike feel heavy; practising them makes the switch automatic and shows the right race pace.",
  },
  compromised_running: {
    name: "Compromised running",
    trains: "running on tired legs, Hyrox-style",
    evidence: "practice",
    source: "standard Hyrox coaching",
    weeks: 4,
    session:
      "Once or twice a week 4-8 rounds of a Hyrox station (sled, wall balls, burpee broad jumps, lunges, at race weight) straight into 1 km at race pace, settling into rhythm within the first 200 m.",
    recovery: "3-4 rounds.",
    explain: "Hyrox is won in the runs between stations; practising them on tired legs keeps race pace from collapsing.",
  },
  css_swim: {
    name: "CSS swim intervals",
    trains: "swim threshold pace",
    evidence: "practice",
    source: "standard swim coaching (Critical Swim Speed)",
    weeks: 6,
    session:
      "Once a week 8-10 × 100 m at Critical Swim Speed (the pace from the 400 m and 200 m test) with 10-15 s rest; later in the block 4-5 × 200 m. Technique work stays in the other swims.",
    recovery: "6 × 100 m.",
    explain: "CSS is the swim version of threshold: short rests keep the pace honest and teach an even rhythm for the race.",
  },
};

const FOUNDATION =
  "Foundation every week (polarized 80/20): about 80% of the training time easy (zone 1-2), about 20% hard, and little in between. Easy days stay easy so the block's key sessions can be truly hard.";

// Candidates per phase, in order. weeks overrides the method's default length.
function phaseCandidates({ eventType, discipline, phase, ctl }) {
  const trained = Number(ctl) >= 50;
  if (phase === "base") return [{ key: "aerobic_base" }];
  if (discipline === "triathlon") {
    if (phase === "build") return [{ key: trained ? "intervals_30_15" : "norwegian_4x4" }];
    if (phase === "peak") return [{ key: "bricks" }];
  }
  if (discipline === "hyrox") {
    if (phase === "build") return [{ key: "norwegian_4x4" }];
    if (phase === "peak") return [{ key: "compromised_running" }];
  }
  if (eventType === "half" || eventType === "marathon") {
    if (phase === "build") return [{ key: "norwegian_4x4", weeks: 3 }, { key: eventType === "marathon" ? "norwegian_singles" : "threshold" }];
    if (phase === "peak") return [{ key: "race_pace_long" }];
  }
  // 5k, 10k and other events
  if (phase === "build") return [{ key: "norwegian_4x4" }, { key: "threshold" }];
  if (phase === "peak") return [{ key: "threshold" }];
  return [];
}

// Without a race: rotate through these, one block after the other.
const NO_RACE_ROTATION = ["aerobic_base", "norwegian_4x4", "threshold"];

/** Monday of the week of a YYYY-MM-DD date. */
function mondayOf(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
function addWeeks(monday, n) {
  const d = new Date(`${monday}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * n);
  return d.toISOString().slice(0, 10);
}
function weeksBetween(a, b) {
  return Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / (7 * 86400000));
}

/** Where the athlete is for a week: season phase, event, flags. No race: phase null. */
async function weekContext(userId, weekStart) {
  const meta = await dbGet(`SELECT event_type, flags_json FROM season_meta WHERE user_id = ?`, [userId]);
  const row = meta ? await dbGet(`SELECT phase, is_recovery FROM season_weeks WHERE user_id = ? AND week_start = ?`, [userId, weekStart]) : null;
  let flags = {};
  try {
    flags = JSON.parse((meta && meta.flags_json) || "{}") || {};
  } catch (e) {}
  const eventType = meta ? meta.event_type : null;
  let discipline = "general";
  try {
    const types = require("./seasonPlan").EVENT_TYPES;
    if (eventType && types[eventType]) discipline = types[eventType].discipline;
  } catch (e) {}
  let phaseStart = null;
  let phaseWeeksLeft = null;
  if (row) {
    const weeks = await dbAll(`SELECT week_start, phase FROM season_weeks WHERE user_id = ? ORDER BY week_start`, [userId]);
    const i = weeks.findIndex((w) => w.week_start === weekStart);
    let s = i;
    while (s > 0 && weeks[s - 1].phase === row.phase) s--;
    let e = i;
    while (e < weeks.length - 1 && weeks[e + 1].phase === row.phase) e++;
    phaseStart = weeks[s].week_start;
    phaseWeeksLeft = e - i + 1;
  }
  return {
    phase: row ? row.phase : null,
    isRecovery: Boolean(row && row.is_recovery),
    eventType,
    discipline,
    timeLimited: Boolean(flags.timeLimited),
    phaseStart,
    phaseWeeksLeft,
  };
}

/** The candidate list for a context, with the beginner and time-limited rules applied. */
function candidatesFor(ctx, ctl) {
  if (Number(ctl) < 15) return [{ key: "aerobic_base" }];
  let list = phaseCandidates({ eventType: ctx.eventType, discipline: ctx.discipline, phase: ctx.phase, ctl });
  if (ctx.timeLimited) {
    list = list.map((c) => (c.key === "threshold" || c.key === "norwegian_singles" ? { key: "sprint_intervals" } : c));
  }
  return list;
}

/** Picks the next block: the first candidate not yet done in this phase. */
function chooseNext(ctx, ctl, previousKey, usedInPhase) {
  if (!ctx.phase) {
    if (Number(ctl) < 15) return { key: "aerobic_base" };
    if (!previousKey) return { key: Number(ctl) >= 30 ? "norwegian_4x4" : "aerobic_base" };
    const i = NO_RACE_ROTATION.indexOf(previousKey);
    return { key: NO_RACE_ROTATION[(i + 1) % NO_RACE_ROTATION.length] };
  }
  const list = candidatesFor(ctx, ctl);
  if (!list.length) return null;
  return list.find((c) => !usedInPhase.includes(c.key)) || list.find((c) => c.key !== previousKey) || list[0];
}

const blockEnd = (b) => addWeeks(b.start_week, b.weeks);

/**
 * The block for a week (YYYY-MM-DD Monday), creating the next one when needed.
 * Returns { block, method, weekOfBlock, ctx } or { block: null, ctx } in taper and race week.
 *
 * Only the planners and the athlete's own choice create blocks (create: true). The app and the
 * chat context only read (create: false), so a week planned before its block existed is never
 * labelled with a method its sessions don't follow.
 */
async function ensureBlock(userId, weekStart, { ctl = 0, create = true } = {}) {
  const ctx = await weekContext(userId, weekStart);
  if (ctx.phase === "taper" || ctx.phase === "race") return { block: null, ctx };

  const current = await dbGet(
    `SELECT * FROM training_blocks WHERE user_id = ? AND start_week <= ? ORDER BY start_week DESC, id DESC LIMIT 1`,
    [userId, weekStart]
  );
  const active = current && weekStart < blockEnd(current) && METHODS[current.method_key] ? current : null;
  if (active) {
    // Fitness near the 50 line must not flip a triathlete between 4x4 and 30/15 mid-block;
    // crossing the beginner line (15) does end it, both ways.
    const ctls = Number(ctl) < 15 ? [ctl] : [ctl, 40, 60];
    const fits =
      active.source === "athlete" ||
      !ctx.phase ||
      ctls.some((x) => candidatesFor(ctx, x).some((c) => c.key === active.method_key));
    if (fits) return describe(active, weekStart, ctx);
    if (!create) return { block: null, ctx };
    // The phase changed under it (race moved, new race): end it before this week.
    await endBlockBefore(active, weekStart);
  }
  if (!create) return { block: null, ctx };

  const used = ctx.phaseStart
    ? (await dbAll(`SELECT method_key FROM training_blocks WHERE user_id = ? AND start_week >= ? AND start_week < ?`, [userId, ctx.phaseStart, weekStart])).map((r) => r.method_key)
    : [];
  const next = chooseNext(ctx, ctl, current ? current.method_key : null, used);
  if (!next) return { block: null, ctx };
  let weeks = next.weeks || METHODS[next.key].weeks;
  if (ctx.phaseWeeksLeft !== null) {
    weeks = Math.min(weeks, ctx.phaseWeeksLeft);
    if (ctx.phaseWeeksLeft - weeks < 2) weeks = ctx.phaseWeeksLeft;
  }
  const r = await dbRun(`INSERT INTO training_blocks (user_id, method_key, start_week, weeks, source) VALUES (?, ?, ?, ?, 'auto')`, [userId, next.key, weekStart, weeks]);
  return describe({ id: r.lastID, user_id: userId, method_key: next.key, start_week: weekStart, weeks, source: "auto" }, weekStart, ctx);
}

async function endBlockBefore(block, weekStart) {
  const ran = weeksBetween(block.start_week, weekStart);
  if (ran <= 0) await dbRun(`DELETE FROM training_blocks WHERE id = ?`, [block.id]);
  else await dbRun(`UPDATE training_blocks SET weeks = ? WHERE id = ?`, [ran, block.id]);
}

function describe(block, weekStart, ctx) {
  return { block, method: METHODS[block.method_key], weekOfBlock: weeksBetween(block.start_week, weekStart) + 1, ctx };
}

/**
 * The athlete chose a method in chat ("I want to do 4x4"): it starts this week. "auto" hands the
 * choice back to rooka from this week on.
 */
async function setAthleteMethod(userId, key, todayStr) {
  if (key !== "auto" && !METHODS[key]) return { action: "unknown_method" };
  const weekStart = mondayOf(todayStr);
  const current = await dbGet(
    `SELECT * FROM training_blocks WHERE user_id = ? AND start_week <= ? ORDER BY start_week DESC, id DESC LIMIT 1`,
    [userId, weekStart]
  );
  if (current && weekStart < blockEnd(current)) await endBlockBefore(current, weekStart);
  await dbRun(`DELETE FROM training_blocks WHERE user_id = ? AND start_week > ?`, [userId, weekStart]);
  if (key === "auto") return { action: "auto" };
  await dbRun(`INSERT INTO training_blocks (user_id, method_key, start_week, weeks, source) VALUES (?, ?, ?, ?, 'athlete')`, [userId, key, weekStart, METHODS[key].weeks]);
  return { action: "set", key };
}

/** A method key the coach wrote on a workout, or null. */
function cleanMethodKey(key) {
  return typeof key === "string" && METHODS[key] ? key : null;
}

/** For the weekly planner: what this week's block asks for. */
function plannerBlock(state) {
  const { block, method, weekOfBlock, ctx } = state;
  const lines = ["TRAINING METHOD (this is how the athlete improves; build the week around it):", `- ${FOUNDATION}`];
  if (!block) {
    lines.push(
      `- ${ctx.phase === "race" ? "Race week" : "Taper"}: no method block. Keep one short, sharp session in the style of the last block (e.g. 2-3 short reps at that effort); everything else short and easy.`
    );
  } else {
    lines.push(
      `- Current block: ${method.name} (trains ${method.trains}), week ${weekOfBlock} of ${block.weeks}${block.source === "athlete" ? ", chosen by the athlete" : ""}.`,
      `- Key sessions: ${method.session}`
    );
    if (ctx.isRecovery) lines.push(`- RECOVERY WEEK: ${method.recovery}`);
    lines.push(
      `- Add "method": "${block.method_key}" to every workout that is a key session of this block${block.method_key === "aerobic_base" ? " (here: the long session and the easy runs with strides)" : ""}; other supporting sessions get no "method". In the 'details' of a key session, one short sentence on where it sits in the block (e.g. "Week ${weekOfBlock} of your ${method.name} block: ...").`
    );
  }
  if (ctx.discipline === "triathlon" && ctx.phase !== "taper" && ctx.phase !== "race") {
    lines.push(`- Swim, every week: ${METHODS.css_swim.session} Tag it "method": "css_swim".`);
  }
  return lines.join("\n");
}

/** For the chat's per-message context: the athlete's block now. */
function chatContextLine(state) {
  const { block, method, weekOfBlock, ctx } = state;
  if (!block && (ctx.phase === "taper" || ctx.phase === "race")) {
    return `CURRENT TRAINING METHOD: none (${ctx.phase === "race" ? "race week" : "taper"}); the foundation is 80/20.`;
  }
  if (!block) return "CURRENT TRAINING METHOD: none yet; Sunday evening's weekly plan starts the block that fits the season phase. The foundation is 80/20.";
  return `CURRENT TRAINING METHOD: ${method.name} ("${block.method_key}"), week ${weekOfBlock} of ${block.weeks}${block.source === "athlete" ? ", chosen by the athlete" : ", chosen by rooka for this phase"}${ctx.phase ? ` (season phase: ${ctx.phase})` : " (no race planned: blocks rotate)"}${ctx.isRecovery ? ", recovery week" : ""}. Foundation: 80/20.`;
}

/** The static method catalogue for the chat rules (part of the cached prefix). */
function catalogueForChat() {
  return Object.entries(METHODS)
    .map(([key, m]) => `  - "${key}": ${m.name}, trains ${m.trains}. Key session: ${m.session} Why it works: ${m.explain} Evidence: ${m.evidence} (${m.source}).`)
    .join("\n");
}

/** For the app (GET /api/training-method). */
async function currentForApp(userId, todayStr, ctl) {
  const weekStart = mondayOf(todayStr);
  const state = await ensureBlock(userId, weekStart, { ctl, create: false });
  const sessions = await dbAll(
    `SELECT date, sport, description, method FROM micro_plan WHERE user_id = ? AND date >= ? AND date < ? AND method IS NOT NULL ORDER BY date`,
    [userId, weekStart, addWeeks(weekStart, 1)]
  );
  if (!state.block) return { method: null, phase: state.ctx.phase, sessions };
  const m = state.method;
  return {
    method: {
      key: state.block.method_key,
      name: m.name,
      trains: m.trains,
      explain: m.explain,
      evidence: m.evidence,
      source: m.source,
      weekOfBlock: state.weekOfBlock,
      weeks: state.block.weeks,
      chosenBy: state.block.source,
    },
    phase: state.ctx.phase,
    isRecovery: state.ctx.isRecovery,
    sessions,
  };
}

module.exports = {
  METHODS,
  FOUNDATION,
  NO_RACE_ROTATION,
  mondayOf,
  phaseCandidates,
  ensureBlock,
  setAthleteMethod,
  cleanMethodKey,
  plannerBlock,
  chatContextLine,
  catalogueForChat,
  currentForApp,
};
