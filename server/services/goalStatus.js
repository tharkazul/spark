/**
 * "Is my goal realistic?", answered the rooka way: training fits the athlete's
 * life, not the other way round. This never tells anyone to pick a smaller event
 * or find more hours. It says where they are, what their available time can
 * build, and what the coach focuses on to get the most out of it.
 *
 * Statuses:
 *   on_track      the estimate is at (or within 2% of) the target
 *   within_reach  2-8% away; the plan as it stands should close it
 *   ambitious     further away; the coach prioritises what moves the needle most
 *   building      no target time, or not enough data for an estimate yet
 *
 * Computed only here (the app displays it). The trends come from the activity
 * and weigh-in history, so they show from the first day.
 */
const db = require("./db");
const seasonPlan = require("./seasonPlan");
const athleteZones = require("./athleteZones");

const dbAll = (sql, params = []) => new Promise((resolve) => db.all(sql, params, (err, rows) => resolve(err || !rows ? [] : rows)));
const dbGet = (sql, params = []) => new Promise((resolve) => db.get(sql, params, (err, row) => resolve(err ? null : row || null)));

const RIEGEL_EXPONENT = 1.06;
const RUN_TYPES = new Set(["run", "virtualrun", "trailrun", "treadmill"]);
const RIDE_TYPES = new Set(["ride", "virtualride", "bike", "ebikeride", "gravelride", "mountainbikeride", "cycling"]);
const sportKey = (t) => String(t || "").toLowerCase().replace(/\s+/g, "");

/** "3:45:00", "3:45", "3h 45m", "45:30", "45 min" -> seconds. Short events read h:mm as mm:ss. */
function parseTargetSeconds(value, distanceKm = 0) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim().toLowerCase();
  if (!s) return null;
  let m = s.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3];
  m = s.match(/^(\d{1,3}):(\d{2})$/);
  if (m) return distanceKm >= 21 ? +m[1] * 3600 + +m[2] * 60 : +m[1] * 60 + +m[2];
  const h = s.match(/(\d+(?:[.,]\d+)?)\s*(h|u|uur|hours?|std)/);
  const mi = s.match(/(\d+)\s*(m|min|minutes?)\b/);
  const sec = s.match(/(\d+)\s*(s|sec|seconds?)\b/);
  if (h || mi || sec) {
    return (h ? parseFloat(h[1].replace(",", ".")) * 3600 : 0) + (mi ? +mi[1] * 60 : 0) + (sec ? +sec[1] : 0);
  }
  return null;
}

// Race-time estimate (approved 2026-10-13, replacing "fastest single run"):
// - runs recorded by a watch or app (heart rate, or a Strava / Apple Health / Suunto id);
//   typed-in entries only when there is nothing else
// - plausible paces only (2:50-12:00 min/km), duplicates removed, last 8 weeks
// - runs of 0.5x-3x the race distance, so a half marathon doesn't predict a 5K
// - runs with an average heart rate in zone 3 or higher come first: those are
//   real efforts, so they predict a race best; easy runs only when there are none
// - the median of the 3 fastest Riegel predictions: a good normal day, not the best day
const ESTIMATE_WINDOW_DAYS = 56;
const MIN_PACE = 2.83;
const MAX_PACE = 12;

function zoneForHr(hr, hrZones) {
  if (!(hr > 0) || !Array.isArray(hrZones) || hrZones.length === 0) return null;
  const sorted = [...hrZones].sort((x, y) => Number(x.zone) - Number(y.zone));
  if (hr < sorted[0].min) return Number(sorted[0].zone);
  const hit = sorted.find((z) => hr >= z.min && hr <= z.max);
  if (hit) return Number(hit.zone);
  return Number(sorted[sorted.length - 1].zone);
}

/** Pure part of the estimate, so it can be tested without a database. */
function pickRaceEstimate(runs, distanceKm, hrZones) {
  const valid = runs.filter((r) => {
    if (!(r.distance_km > 0) || !(r.moving_time_min > 0)) return false;
    const pace = r.moving_time_min / r.distance_km;
    return pace >= MIN_PACE && pace <= MAX_PACE;
  });
  const recorded = valid.filter(
    (r) => (r.average_heartrate || 0) > 0 || r.strava_activity_id || r.healthkit_workout_id || r.suunto_workout_id || r.wahoo_workout_id
  );
  const pool = recorded.length ? recorded : valid;
  const lo = Math.max(3, 0.5 * distanceKm);
  const hi = 3 * distanceKm;
  let band = pool.filter((r) => r.distance_km >= lo && r.distance_km <= hi);
  if (!band.length) band = pool.filter((r) => r.distance_km >= 3);
  if (!band.length) return null;

  const hard = band.filter((r) => (zoneForHr(r.average_heartrate, hrZones) || 0) >= 3);
  const used = hard.length ? hard : band;
  const preds = used
    .map((r) => ({ r, sec: r.moving_time_min * 60 * Math.pow(distanceKm / r.distance_km, RIEGEL_EXPONENT) }))
    .sort((x, y) => x.sec - y.sec);
  const top = preds.slice(0, 3);
  const mid = top[Math.floor((top.length - 1) / 2)];
  const median = top.length % 2 === 1 ? mid.sec : (top[top.length / 2 - 1].sec + top[top.length / 2].sec) / 2;
  return {
    seconds: Math.round(median),
    basis: {
      runs: used.length,
      hardRuns: hard.length,
      fromHardRuns: hard.length > 0,
      typedIn: recorded.length === 0,
      fastest: { date: String(top[0].r.start_date || "").slice(0, 10), distanceKm: Math.round(top[0].r.distance_km * 10) / 10, minutes: Math.round(top[0].r.moving_time_min) },
    },
  };
}

// --- Race-time estimate (option C v2, live since 2026-10-16) ---
// The median of the 3 fastest predictions ignored a runner's real best: an
// athlete with a 23:05 5K at 94% of max HR was estimated at 24:26 because two
// slower runs sat in his top 3. In order:
//
// 1. A hard effort exists (avg HR >= 88% of max): the fastest one counts, 2%
//    faster for race day (rested, tapered, racing for a PB). A real race gets
//    no bonus; it already was race day. Each week of age costs 0.5%, so a best
//    from 5 weeks ago weighs less than this week's. Max HR rather than zone 4:
//    an automatic 220-age table starts zone 4 at ~80%, which is a tempo run.
// 2. Heart rate vs pace on steady runs says how big the engine is (see
//    heartRateRaceEstimate). No race-day bonus there: an athlete who never runs
//    hard has not trained the speed endurance a race asks for.
// The faster of 1 and 2 counts (approved 2026-10-16): one slow hard run used to
// override heart rate and made the trend jump by 3 minutes for a few weeks.
// 3. Neither: the median estimate above.
// The result is never slower than the median estimate.
const BEST_EFFORT_WINDOW_DAYS = 42;
const BEST_EFFORT_MIN_HR_FRACTION = 0.88;
const RACE_DAY_FACTOR = 0.98;
const AGE_PENALTY_PER_WEEK = 0.005;
const RACE_NAME = /\b(race|wedstrijd|parkrun|wettkampf|carrera|competition)\b/i;

function isHardEffort(r, maxHr) {
  const hr = r.average_heartrate || 0;
  return hr > 0 && maxHr > 0 && hr >= BEST_EFFORT_MIN_HR_FRACTION * maxHr;
}

/**
 * The fastest continuous stretch of laps inside one activity, as a race-time
 * prediction: a 5K effort between a warm-up and a cool-down is invisible in the
 * activity's average. Stretches run from max(3 km, 0.6 x race) to 1.5 x race.
 * Returns null without at least 2 laps or a stretch in that range.
 */
function bestLapStretch(lapsJson, distanceKm) {
  let laps = [];
  try {
    laps = JSON.parse(lapsJson || "[]").filter((l) => l && l.distance > 0 && l.moving_time > 0);
  } catch (_) {}
  if (laps.length < 2) return null;
  const lo = Math.max(3, 0.6 * distanceKm) * 1000;
  const hi = 1.5 * distanceKm * 1000;
  let best = null;
  for (let i = 0; i < laps.length; i++) {
    let metres = 0;
    let seconds = 0;
    let hrMetres = 0;
    let hrSum = 0;
    for (let j = i; j < laps.length; j++) {
      const l = laps[j];
      metres += l.distance;
      seconds += l.moving_time;
      if (l.average_heartrate > 0) {
        hrSum += l.average_heartrate * l.distance;
        hrMetres += l.distance;
      }
      if (metres > hi) break;
      if (metres < lo) continue;
      const raceSec = seconds * Math.pow((distanceKm * 1000) / metres, RIEGEL_EXPONENT);
      if (!best || raceSec < best.raceSec) {
        best = { km: metres / 1000, seconds, hr: hrMetres > 0 ? hrSum / hrMetres : null, raceSec, laps: j - i + 1, whole: i === 0 && j === laps.length - 1 };
      }
    }
  }
  return best;
}

function pickRaceEstimateBestEffort(runs, distanceKm, hrZones, { maxHr = null, restingHr = null, asOf, useLapStretches = false } = {}) {
  const fallback = pickRaceEstimate(runs, distanceKm, hrZones);
  const lo = Math.max(3, 0.5 * distanceKm);
  const hi = 3 * distanceKm;
  const day = asOf || seasonPlan.todayStr();
  const from = seasonPlan.addDays(day, -BEST_EFFORT_WINDOW_DAYS);
  const dayMs = new Date(day + "T12:00:00Z").getTime();

  // With useLapStretches, a hard stretch of laps inside a longer session counts
  // too (warm-up + 5K effort + cool-down), judged on the stretch's own heart rate.
  const stretchOf = (r) => {
    if (!useLapStretches) return null;
    const s = bestLapStretch(r.laps_json, distanceKm);
    if (!s || s.whole) return null;
    const hard = s.hr != null ? maxHr > 0 && s.hr >= BEST_EFFORT_MIN_HR_FRACTION * maxHr : isHardEffort(r, maxHr);
    return hard ? s : null;
  };
  const candidates = runs
    .filter((r) => {
      if (!(r.distance_km >= lo && r.distance_km <= hi) || !(r.moving_time_min > 0)) return false;
      const pace = r.moving_time_min / r.distance_km;
      const d = String(r.start_date || "").slice(0, 10);
      return pace >= MIN_PACE && pace <= MAX_PACE && d >= from && d <= day && (isHardEffort(r, maxHr) || stretchOf(r));
    })
    .map((r) => {
      const weeksAgo = Math.max(0, (dayMs - new Date(String(r.start_date).slice(0, 10) + "T12:00:00Z").getTime()) / (7 * 86400000));
      const isRace = RACE_NAME.test(String(r.name || ""));
      const whole = isHardEffort(r, maxHr) ? r.moving_time_min * 60 * Math.pow(distanceKm / r.distance_km, RIEGEL_EXPONENT) : Infinity;
      const stretch = stretchOf(r);
      const riegel = stretch && stretch.raceSec < whole ? stretch.raceSec : whole;
      return { r, isRace, weeksAgo, stretch: stretch && stretch.raceSec < whole ? stretch : null, sec: riegel * (isRace ? 1 : RACE_DAY_FACTOR) * (1 + AGE_PENALTY_PER_WEEK * weeksAgo) };
    })
    .sort((x, y) => x.sec - y.sec);

  // Both signals are evidence of what the athlete can do on a good day, so the
  // faster one counts: one slow hard run (heat, hills, a brick) must not pull
  // the estimate below what heart rate shows week after week.
  const options = [];
  const best = candidates[0];
  if (best) {
    options.push({
      seconds: Math.round(best.sec),
      basis: {
        method: "best_effort",
        hardEfforts: candidates.length,
        raceDayBonus: !best.isRace,
        weeksAgo: Math.round(best.weeksAgo * 10) / 10,
        fastest: best.stretch
          ? { date: String(best.r.start_date || "").slice(0, 10), distanceKm: Math.round(best.stretch.km * 10) / 10, minutes: Math.round(best.stretch.seconds / 60), seconds: Math.round(best.stretch.seconds), avgHr: best.stretch.hr ? Math.round(best.stretch.hr) : null, withinLongerRun: true }
          : { date: String(best.r.start_date || "").slice(0, 10), distanceKm: Math.round(best.r.distance_km * 10) / 10, minutes: Math.round(best.r.moving_time_min), seconds: Math.round(best.r.moving_time_min * 60), avgHr: Math.round(best.r.average_heartrate) },
      },
    });
  }
  const hrEst = heartRateRaceEstimate(runs, distanceKm, { maxHr, restingHr });
  if (hrEst) {
    options.push({ seconds: hrEst.seconds, basis: { method: "heart_rate", vdot: hrEst.vdot, steadyRuns: hrEst.runs } });
  }
  const proposed = options.sort((a, b) => a.seconds - b.seconds)[0] || null;

  if (!proposed || (fallback && fallback.seconds <= proposed.seconds)) {
    return fallback && { ...fallback, basis: { ...fallback.basis, method: "median" } };
  }
  // App builds from before 'method' existed label the estimate from the median
  // fields (runs, fromHardRuns, typedIn); keep sending them so those still read sensibly.
  return { ...proposed, basis: { ...(fallback ? fallback.basis : {}), ...proposed.basis } };
}

// --- Race time from heart rate vs pace, for athletes with no hard effort ---
// Heart-rate reserve tracks the fraction of VO2max in use (Swain), so a steady
// run says how much of the engine that pace needs:
//   VO2max = 3.5 + (VO2(pace) - 3.5) / %HRR
// Daniels' VO2-at-velocity and sustainable-fraction curves then turn that VO2max
// into a race time. Single runs scatter a lot (hills, heat, drift, optical HR
// dropouts), so the 75th percentile of the per-run values counts: the very top
// is mostly sensor error, the middle is dragged down by stop-start sessions.
// Very sensitive to max and resting HR, so both have to be known, not assumed.
const HR_ESTIMATE_PERCENTILE = 0.75;
const HR_ESTIMATE_MAX_PACE = 8; // min/km; slower is walking, stop-start or a game
const HR_ESTIMATE_MAX_LAP_SPREAD = 0.25;
const NOT_A_RUN_NAME = /hockey|voetbal|football|soccer|game|match|wedstrijd/i;

function danielsVo2(vMetresPerMin) {
  return -4.6 + 0.182258 * vMetresPerMin + 0.000104 * vMetresPerMin * vMetresPerMin;
}
function danielsFraction(minutes) {
  return 0.8 + 0.1894393 * Math.exp(-0.012778 * minutes) + 0.2989558 * Math.exp(-0.1932605 * minutes);
}
/** Race time (seconds) a VO2max/VDOT predicts over distanceKm, by bisection. */
function raceSecondsFromVdot(vdot, distanceKm) {
  if (!(vdot > 0)) return null;
  const metres = distanceKm * 1000;
  let lo = 1;
  let hi = 600;
  for (let i = 0; i < 60; i++) {
    const t = (lo + hi) / 2;
    if (danielsVo2(metres / t) / danielsFraction(t) > vdot) lo = t;
    else hi = t;
  }
  return Math.round(((lo + hi) / 2) * 60);
}

/** Coefficient of variation of lap paces; null without at least 2 usable laps. */
function lapPaceSpread(lapsJson) {
  let laps = [];
  try {
    laps = JSON.parse(lapsJson || "[]").filter((l) => l.distance > 50 && l.moving_time > 0);
  } catch (_) {}
  if (laps.length < 2) return null;
  const paces = laps.map((l) => l.moving_time / (l.distance / 1000));
  const mean = paces.reduce((a, b) => a + b, 0) / paces.length;
  return Math.sqrt(paces.reduce((a, p) => a + (p - mean) ** 2, 0) / paces.length) / mean;
}

/** A run whose average pace reflects a steady effort: not a game, not intervals, not a walk. */
function isSteadyRun(r) {
  if (!(r.distance_km >= 3) || !(r.moving_time_min >= 20) || !((r.average_heartrate || 0) > 0)) return false;
  if (r.moving_time_min / r.distance_km > HR_ESTIMATE_MAX_PACE) return false;
  if (NOT_A_RUN_NAME.test(String(r.name || ""))) return false;
  const spread = lapPaceSpread(r.laps_json);
  return spread == null || spread <= HR_ESTIMATE_MAX_LAP_SPREAD;
}

function heartRateRaceEstimate(runs, distanceKm, { maxHr, restingHr } = {}) {
  if (!(maxHr > 0) || !(restingHr > 0) || maxHr <= restingHr) return null;
  const vdots = runs
    .filter(isSteadyRun)
    .map((r) => {
      const hrr = (r.average_heartrate - restingHr) / (maxHr - restingHr);
      if (hrr < 0.5 || hrr > 0.85) return null; // aerobic range only; the relation breaks near max
      const v = (r.distance_km * 1000) / r.moving_time_min;
      return 3.5 + (danielsVo2(v) - 3.5) / hrr;
    })
    .filter((v) => v != null)
    .sort((a, b) => a - b);
  if (vdots.length < 3) return null;
  const vdot = vdots[Math.min(vdots.length - 1, Math.round(HR_ESTIMATE_PERCENTILE * (vdots.length - 1)))];
  return { seconds: raceSecondsFromVdot(vdot, distanceKm), vdot: Math.round(vdot * 10) / 10, runs: vdots.length };
}

/**
 * Max and resting HR as measured, never assumed: the saved max HR goes stale
 * when an athlete runs harder than they thought they could, so the highest
 * recorded in the last year wins when it is higher. No 220-age fallback; the
 * heart-rate estimate is too sensitive to max HR to run on a guess.
 */
async function getRaceHeartRate(userId) {
  const today = seasonPlan.todayStr();
  const [metrics, observed, rest] = await Promise.all([
    athleteZones.getAthleteMetrics(userId),
    dbGet(`SELECT MAX(max_heartrate) AS v FROM activities WHERE user_id = ? AND substr(start_date, 1, 10) >= ?`, [userId, seasonPlan.addDays(today, -365)]),
    dbAll(`SELECT resting_hr FROM biometrics WHERE user_id = ? AND resting_hr > 0 AND date >= ? ORDER BY resting_hr`, [userId, seasonPlan.addDays(today, -30)]),
  ]);
  const maxHr = Math.max(metrics.max_hr || 0, (observed && observed.v) || 0) || null;
  // Resting HR moves with stress and fatigue, so a month of watch readings
  // (at least a week's worth) beats the single number on the profile.
  const watchResting = rest.length >= 7 ? rest[Math.floor(rest.length / 2)].resting_hr : null;
  const restingHr = watchResting || metrics.resting_hr || (rest.length ? rest[Math.floor(rest.length / 2)].resting_hr : null);
  const restingFrom = watchResting ? "biometrics (30d median)" : metrics.resting_hr ? "profile" : rest.length ? "biometrics (fewer than 7 readings)" : null;
  return { maxHr, restingHr, savedMaxHr: metrics.max_hr || null, observedMaxHr: (observed && observed.v) || null, restingFrom };
}

const TREND_WEEKS = 12;

/**
 * Today's estimate plus one per week for the last TREND_WEEKS weeks, each from
 * the runs in the 8 weeks before that day. Worked out from the activity history,
 * so the trend line is there from day one instead of building up from snapshots.
 */
// The estimate only changes when the athlete's runs, heart-rate numbers or zones
// change, or a day passes. Opening the goal page again reuses the last result;
// a cheap fingerprint query replaces loading every run with its laps.
const ESTIMATE_CACHE_MAX = 2000;
const estimateCache = new Map(); // userId -> { key, value }

async function estimateFingerprint(userId, distanceKm, since, today) {
  const [acts, hr, zones] = await Promise.all([
    dbGet(
      `SELECT COUNT(*) AS n, MAX(id) AS maxId, TOTAL(moving_time_min) AS t, TOTAL(distance_km) AS d,
              TOTAL(COALESCE(average_heartrate, 0)) AS h, TOTAL(COALESCE(is_hidden, 0)) AS hidden, TOTAL(LENGTH(laps_json)) AS laps
       FROM activities WHERE user_id = ? AND substr(start_date, 1, 10) >= ?`,
      [userId, since]
    ),
    getRaceHeartRate(userId).catch(() => ({})),
    athleteZones.resolveZonesForUser(userId, "Run").catch(() => ({ hrZones: null })),
  ]);
  return JSON.stringify([today, distanceKm, acts, hr.maxHr, hr.restingHr, zones.hrZones]);
}

async function estimateRaceSeconds(userId, distanceKm) {
  const today = seasonPlan.todayStr();
  const since = seasonPlan.addDays(today, -(ESTIMATE_WINDOW_DAYS + TREND_WEEKS * 7));
  const key = await estimateFingerprint(userId, distanceKm, since, today);
  const hit = estimateCache.get(userId);
  if (hit && hit.key === key) return hit.value;
  const value = await computeRaceEstimate(userId, distanceKm, today, since);
  if (estimateCache.size >= ESTIMATE_CACHE_MAX) estimateCache.delete(estimateCache.keys().next().value);
  estimateCache.delete(userId);
  estimateCache.set(userId, { key, value });
  return value;
}

async function computeRaceEstimate(userId, distanceKm, today, since) {
  const runs = seasonPlan.dedupeActivities(
    (await dbAll(
      `SELECT name, sport_type, distance_km, moving_time_min, start_date, average_heartrate, laps_json, strava_activity_id, healthkit_workout_id, suunto_workout_id, wahoo_workout_id
       FROM activities WHERE user_id = ? AND substr(start_date, 1, 10) >= ? AND (is_hidden IS NULL OR is_hidden = 0)`,
      [userId, since]
    )).filter((a) => RUN_TYPES.has(sportKey(a.sport_type)))
  );
  const { hrZones } = await athleteZones.resolveZonesForUser(userId, "Run").catch(() => ({ hrZones: null }));
  const { maxHr, restingHr } = await getRaceHeartRate(userId).catch(() => ({ maxHr: null, restingHr: null }));
  const asOf = (day) => {
    const from = seasonPlan.addDays(day, -ESTIMATE_WINDOW_DAYS);
    return pickRaceEstimateBestEffort(
      runs.filter((r) => {
        const d = String(r.start_date || "").slice(0, 10);
        return d >= from && d <= day;
      }),
      distanceKm,
      hrZones,
      { maxHr, restingHr, asOf: day, useLapStretches: true }
    );
  };
  const current = asOf(today);
  if (!current) return null;
  const trend = [];
  for (let w = TREND_WEEKS; w >= 1; w--) {
    const day = seasonPlan.addDays(today, -7 * w);
    const e = asOf(day);
    if (e) trend.push({ date: day, value: e.seconds });
  }
  trend.push({ date: today, value: current.seconds });
  return { ...current, trend };
}

async function longestRecent(userId, types, field, days = 28) {
  const since = seasonPlan.addDays(seasonPlan.todayStr(), -days);
  const rows = await dbAll(
    `SELECT sport_type, ${field} AS v FROM activities WHERE user_id = ? AND substr(start_date, 1, 10) >= ? AND (is_hidden IS NULL OR is_hidden = 0)`,
    [userId, since]
  );
  return rows.filter((r) => types.has(sportKey(r.sport_type))).reduce((m, r) => Math.max(m, r.v || 0), 0);
}


function statusFromGap(gapPct) {
  if (gapPct <= 0.02) return "on_track";
  if (gapPct <= 0.08) return "within_reach";
  return "ambitious";
}

/** Status for the main race goal, using the season plan's event type and flags. */
async function getRaceStatus(userId, season) {
  if (!season) return null;
  const goal = await seasonPlan.getMainRaceGoal(userId);
  if (!goal) return null;
  const cfg = seasonPlan.EVENT_TYPES[season.eventType] || seasonPlan.EVENT_TYPES.other;
  // Compare against what the race usually builds to (or the athlete's availability cap if
  // lower), not the plan's own peak: a low-volume plan can peak below what they've already done.
  const limits = season.flags?.longLimitedBy || [];
  const peakLongs = cfg.long.map((l) => {
    const lim = limits.find((x) => x.sport === l.sport);
    return { sport: l.sport, unit: l.unit, value: lim ? Math.min(l.peak, lim.cap) : l.peak };
  });

  // Long-session readiness: what was done in the last 4 weeks vs the plan's peak.
  const readiness = [];
  for (const l of peakLongs) {
    if (!l.value) continue;
    let done = 0;
    if (l.sport === "Run") done = await longestRecent(userId, RUN_TYPES, "distance_km");
    else if (l.sport === "Bike") done = await longestRecent(userId, RIDE_TYPES, "moving_time_min");
    else done = await longestRecent(userId, new Set([...RUN_TYPES, ...RIDE_TYPES, "swim", "weighttraining", "workout"]), "moving_time_min");
    readiness.push({ sport: l.sport, unit: l.unit, done: Math.round(done * (l.unit === "km" ? 10 : 1)) / (l.unit === "km" ? 10 : 1), peak: l.value });
  }

  // Consistency: plan weeks that reached at least 80% of their planned volume, out of
  // every week in the plan ("2/8", read alongside "Week 2 of 8"). Finished weeks count
  // when they made it; the current week as soon as it has.
  const ON_TARGET_SHARE = 0.8;
  const planWeeks = season.weeks.filter((w) => w.volume > 0);
  const onTarget = (w) => (w.actualVolume || 0) >= w.volume * ON_TARGET_SHARE;
  const consistency = planWeeks.length
    ? {
        weeksOnTarget: planWeeks.filter((w) => (w.isPast || w.isCurrent) && onTarget(w)).length,
        weeks: planWeeks.length,
      }
    : null;

  const base = {
    kind: "race",
    eventType: season.eventType,
    raceName: season.raceName,
    raceDate: season.raceDate,
    daysToRace: season.daysToRace,
    timeLimited: Boolean(season.flags?.timeLimited),
    longLimitedBy: season.flags?.longLimitedBy || [],
    shortBuild: Boolean(season.flags?.shortBuild),
    readiness,
    consistency,
  };

  const targetSec = goal.target_mode === "time" ? parseTargetSeconds(goal.target_value, cfg.distanceKm || 0) : null;
  if (cfg.distanceKm) {
    const est = await estimateRaceSeconds(userId, cfg.distanceKm);
    const trend = est ? est.trend.map((p) => ({ ...p, target: targetSec })) : [];
    if (est && targetSec) {
      const gapPct = (est.seconds - targetSec) / targetSec;
      return { ...base, status: statusFromGap(gapPct), estimateSec: est.seconds, targetSec, gapSec: est.seconds - targetSec, basis: est.basis, trend };
    }
    return { ...base, status: "building", estimateSec: est ? est.seconds : null, targetSec, basis: est ? est.basis : null, trend };
  }
  return { ...base, status: "building", estimateSec: null, targetSec, trend: [] };
}

/** Status for a body-weight goal: the trend needed against the trend so far. */
async function getBodyStatus(userId) {
  const goal = await dbGet(
    `SELECT name, date, target_weight FROM milestones WHERE user_id = ? AND goal_type = 'physiological' AND target_weight IS NOT NULL ORDER BY is_main DESC, date ASC LIMIT 1`,
    [userId]
  );
  if (!goal || !goal.target_weight) return null;
  const rows = await dbAll(
    `SELECT date, weight_kg FROM biometrics WHERE user_id = ? AND weight_kg IS NOT NULL AND date >= ? ORDER BY date ASC`,
    [userId, seasonPlan.addDays(seasonPlan.todayStr(), -35)]
  );
  const base = { kind: "body", goalName: goal.name, goalDate: goal.date, targetKg: goal.target_weight };
  if (rows.length === 0) return { ...base, status: "building", currentKg: null, trend: [] };

  const current = rows[rows.length - 1].weight_kg;
  // The athlete's own weigh-ins over the last 12 weeks (one per day), not page-view snapshots.
  const trend = (await dbAll(
    `SELECT date, weight_kg AS value FROM biometrics WHERE user_id = ? AND weight_kg IS NOT NULL AND date >= ? ORDER BY date ASC`,
    [userId, seasonPlan.addDays(seasonPlan.todayStr(), -84)]
  )).map((r) => ({ date: String(r.date).slice(0, 10), value: r.value, target: goal.target_weight }));

  // Least-squares slope in kg/week over the last 5 weeks.
  let ratePerWeek = null;
  if (rows.length >= 3) {
    const t0 = new Date(rows[0].date + "T12:00:00Z").getTime();
    const xs = rows.map((r) => (new Date(r.date + "T12:00:00Z").getTime() - t0) / (7 * 86400000));
    const ys = rows.map((r) => r.weight_kg);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    if (den > 0) ratePerWeek = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / den;
  }

  const weeksLeft = goal.date
    ? Math.max(0.5, (new Date(String(goal.date).slice(0, 10) + "T12:00:00Z") - new Date(seasonPlan.todayStr() + "T12:00:00Z")) / (7 * 86400000))
    : null;
  const toGo = goal.target_weight - current; // negative = lose weight
  const neededPerWeek = weeksLeft ? toGo / weeksLeft : null;

  let status = "building";
  if (Math.abs(toGo) < 0.3) status = "on_track";
  else if (neededPerWeek !== null && ratePerWeek !== null) {
    const sameDirection = Math.sign(ratePerWeek) === Math.sign(neededPerWeek);
    const achieved = sameDirection ? Math.abs(ratePerWeek) / Math.abs(neededPerWeek) : 0;
    // More than ~1% of body weight a week isn't healthy; call that ambitious whatever the trend.
    const tooFast = Math.abs(neededPerWeek) > current * 0.01;
    status = tooFast ? "ambitious" : achieved >= 0.9 ? "on_track" : achieved >= 0.5 ? "within_reach" : "ambitious";
  }
  return {
    ...base,
    status,
    currentKg: Math.round(current * 10) / 10,
    ratePerWeek: ratePerWeek === null ? null : Math.round(ratePerWeek * 100) / 100,
    neededPerWeek: neededPerWeek === null ? null : Math.round(neededPerWeek * 100) / 100,
    trend,
  };
}

module.exports = {
  getRaceStatus,
  getBodyStatus,
  parseTargetSeconds,
  estimateRaceSeconds,
  pickRaceEstimate,
  pickRaceEstimateBestEffort,
  bestLapStretch,
  heartRateRaceEstimate,
  getRaceHeartRate,
  isSteadyRun,
  raceSecondsFromVdot,
  zoneForHr,
  statusFromGap,
};
