const db = require("./db");
const zones = require("./zones");
const athleteFacts = require("./athleteFacts");

/**
 * Resolves an athlete's zone tables, with a deliberate fallback chain:
 *
 *   1. a table saved for that exact sport   (Swim HR differs from Run HR)
 *   2. the athlete's 'default' table
 *   3. tables derived on the fly from max HR / FTP
 *   4. nothing — the caller then scores at a neutral multiplier
 *
 * Step 3 matters: an athlete who has given their date of birth gets sensible
 * zones immediately, without having to visit a settings screen first.
 */

// The onboarding baseline fields are free-text labels, so the same value can
// arrive under several spellings. Match generously, write back canonically.
/** Used for scoring when neither a max HR nor an age is known. */
const FALLBACK_MAX_HR = 190;

const METRIC_ALIASES = {
  max_hr: ["max_hr", "maxhr", "max hr", "max heart rate", "maximum hr", "hr max"],
  resting_hr: ["resting_hr", "restinghr", "resting hr", "rest hr"],
  ftp: ["ftp", "ftp (watts)", "ftp watts", "functional threshold power"],
};

function normaliseMetricKey(raw) {
  const k = String(raw || "").trim().toLowerCase();
  for (const [canonical, aliases] of Object.entries(METRIC_ALIASES)) {
    if (aliases.includes(k)) return canonical;
  }
  return null;
}

function getAthleteMetrics(userId) {
  return new Promise((resolve) => {
    db.all(
      `SELECT metric, value FROM athlete_metrics WHERE user_id = ?`,
      [userId],
      (err, rows) => {
        const out = {};
        if (!err && rows) {
          for (const r of rows) {
            const key = normaliseMetricKey(r.metric);
            const num = parseFloat(String(r.value).replace(/[^0-9.]/g, ""));
            if (key && !isNaN(num) && num > 0) out[key] = num;
          }
        }
        resolve(out);
      }
    );
  });
}

/**
 * What the heart-rate table in effect rests on, for "Based on ..." under a workout:
 *   { kind: "own" }                 the athlete's (or coach's) own table
 *   { kind: "max_hr" | "age", value }  derived from a known max HR, or one estimated from age
 *   null                            nothing known (the 190 bpm stand-in): not worth showing as theirs
 */
function hrBasisOf(table, source, metricMaxHr, age) {
  if (!Array.isArray(table) || table.length === 0) return null;
  if (source && source !== "derived") return { kind: "own" };
  // A derived table's top is the max HR it was built from, which may be older than today's metric.
  const value = Number(table[table.length - 1].max) || null;
  if (!value) return null;
  if (metricMaxHr && Math.round(metricMaxHr) === value) return { kind: "max_hr", value };
  const fromAge = zones.maxHrFromAge(age);
  // A few beats of room: the table keeps the age the athlete had when it was made.
  if (fromAge && Math.abs(fromAge - value) <= 5) return { kind: "age", value };
  return value === FALLBACK_MAX_HR ? null : { kind: "max_hr", value };
}

/** The same for power. A run or swim without a table of its own gets none: the default is cycling power. */
function powerBasisOf(table, source, tableSport, sport, ftp) {
  if (!Array.isArray(table) || table.length === 0) return null;
  if (sport !== "Bike" && sport !== "default" && tableSport !== sport) return null;
  if (source && source !== "derived") return { kind: "own" };
  const threshold = table.find((z) => Number(z.zone) === 4);
  const value = threshold && threshold.max ? Math.round(threshold.max / 1.05) : null;
  if (ftp && (!value || Math.abs(value - ftp) <= 1)) return { kind: "ftp", value: Math.round(ftp) };
  return value ? { kind: "ftp", value } : null;
}

// The number each sport's pace zones rest on, in athlete_metrics.
const PACE_METRIC = { Run: "threshold_pace", Swim: "css" };

/**
 * The athlete's pace zones for running or swimming, worked out from their threshold pace or CSS
 * each time, so a new number counts at once. Both null for other sports or without a number.
 * @returns {Promise<{ paceZones: array|null, paceBasis: { kind: string, value: number }|null }>}
 */
async function resolvePaceZones(userId, sport) {
  const key = PACE_METRIC[sport];
  if (!key) return { paceZones: null, paceBasis: null };
  const metric = (await athleteFacts.listMetrics(userId))
    .filter((m) => m.key === key)
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))[0];
  const seconds = metric ? zones.parsePace(metric.value) : null;
  const paceZones = zones.buildPaceZones(sport, seconds);
  return { paceZones, paceBasis: paceZones ? { kind: key, value: Math.round(seconds) } : null };
}

/** Both ends of a pace zone in seconds; null for zones 1 and 5, which are open on one side. */
function paceBandForZone(paceZones, zone) {
  const z = Array.isArray(paceZones) ? paceZones.find((b) => Number(b.zone) === Number(zone)) : null;
  return z && z.min > 0 && z.max != null ? { min: z.min, max: z.max } : null;
}

/** "4:14-3:58/km", "slower than 5:10/km", "faster than 3:58/km". Null when the zone isn't there. */
function paceRangeText(paceZones, zone, sport) {
  const z = Array.isArray(paceZones) ? paceZones.find((b) => Number(b.zone) === Number(zone)) : null;
  if (!z) return null;
  const unit = sport === "Swim" ? "/100m" : "/km";
  if (z.max == null) return `slower than ${zones.formatPace(z.min)}${unit}`;
  if (!z.min) return `faster than ${zones.formatPace(z.max)}${unit}`;
  return `${zones.formatPace(z.max)}-${zones.formatPace(z.min)}${unit}`;
}

/** The athlete's pace zones for a coach prompt. Empty without a threshold pace or CSS. */
async function formatPaceZonesForPrompt(userId) {
  const lines = [];
  for (const sport of ["Run", "Swim"]) {
    const { paceZones, paceBasis } = await resolvePaceZones(userId, sport);
    if (!paceZones) continue;
    const from = `${sport === "Swim" ? "CSS" : "threshold pace"} ${zones.formatPace(paceBasis.value)}`;
    lines.push(`- ${sport} (from ${from}): ${paceZones.map((z) => `Z${z.zone} ${paceRangeText(paceZones, z.zone, sport)}`).join(", ")}`);
  }
  if (!lines.length) return "";
  return `The athlete's own pace zones:
${lines.join("\n")}
The app and the watch use these same ranges for a "pace.zone" step. Whenever you name a pace zone in text or details, quote its range from this table.`;
}

function getSavedZones(userId) {
  return new Promise((resolve) => {
    db.all(
      `SELECT sport, kind, zones_json, source FROM athlete_zones WHERE user_id = ?`,
      [userId],
      (err, rows) => {
        const out = { sources: {} };
        if (!err && rows) {
          for (const r of rows) {
            try {
              out[`${r.sport}:${r.kind}`] = JSON.parse(r.zones_json);
              out.sources[`${r.sport}:${r.kind}`] = r.source;
            } catch (_) {}
          }
        }
        resolve(out);
      }
    );
  });
}

function getUser(userId) {
  return new Promise((resolve) => {
    db.get(
      `SELECT date_of_birth FROM users WHERE id = ?`,
      [userId],
      (err, row) => resolve(err ? null : row)
    );
  });
}

/**
 * @returns {{ hrZones: array|null, powerZones: array|null, maxHr: number|null, ftp: number|null, hrBasis: object|null, powerBasis: object|null, paceZones: array|null, paceBasis: object|null }}
 */
async function resolveZonesForUser(userId, sport = "default") {
  const [saved, metrics, user, pace] = await Promise.all([
    getSavedZones(userId),
    getAthleteMetrics(userId),
    getUser(userId),
    resolvePaceZones(userId, sport),
  ]);

  const pick = (kind) =>
    saved[`${sport}:${kind}`] || saved[`default:${kind}`] || null;

  let hrZones = pick("hr");
  let powerZones = pick("power");

  // Which table the power zones actually came from, so callers can tell a
  // sport's own table apart from the cycling-FTP default. Null means nothing
  // was saved and the bands below are derived from FTP.
  const powerZonesSport = saved[`${sport}:power`]
    ? sport
    : saved[`default:power`]
      ? "default"
      : null;

  const age = zones.ageFromDateOfBirth(user && user.date_of_birth);
  const sourceOf = (kind) => saved.sources[`${sport}:${kind}`] || saved.sources[`default:${kind}`] || null;
  if (!hrZones) {
    const maxHr = metrics.max_hr || zones.maxHrFromAge(age) || FALLBACK_MAX_HR;
    hrZones = zones.buildHrZones(maxHr);
  }
  if (!powerZones) {
    powerZones = zones.buildPowerZones(metrics.ftp);
  }

  return {
    hrZones,
    powerZones,
    powerZonesSport,
    maxHr: metrics.max_hr || zones.maxHrFromAge(age) || null,
    ftp: metrics.ftp || null,
    hrBasis: hrBasisOf(hrZones, sourceOf("hr"), metrics.max_hr, age),
    powerBasis: powerBasisOf(powerZones, sourceOf("power"), powerZonesSport, sport, metrics.ftp),
    ...pace,
  };
}

function saveZones(userId, sport, kind, zonesArray, source = "manual") {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO athlete_zones (user_id, sport, kind, zones_json, source, updated_at)
       VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id, sport, kind) DO UPDATE SET
         zones_json = excluded.zones_json,
         source = excluded.source,
         updated_at = excluded.updated_at`,
      [userId, sport, kind, JSON.stringify(zonesArray), source],
      (err) => (err ? reject(err) : resolve())
    );
  });
}

/**
 * The HR table in effect for a sport (its own, else 'default'), but only when
 * it is the athlete's own: entered on the profile or set with the coach. A
 * 'derived' table is the same %-of-max-HR estimate a watch already makes from
 * age, so it is no reason to override the zones configured on the watch.
 */
function getHrTables(userId) {
  return new Promise((resolve) => {
    db.all(
      `SELECT sport, zones_json, source FROM athlete_zones WHERE user_id = ? AND kind = 'hr'`,
      [userId],
      (err, rows) => {
        const out = {};
        if (!err && rows) {
          for (const r of rows) {
            try {
              out[r.sport] = { zones: JSON.parse(r.zones_json), source: r.source };
            } catch (_) {}
          }
        }
        resolve(out);
      }
    );
  });
}

function ownHrTable(tables, sport) {
  const table = (sport && tables[sport]) || tables.default;
  return table && table.source !== "derived" && Array.isArray(table.zones) ? table.zones : null;
}

async function resolveWatchHrZones(userId, sport) {
  return ownHrTable(await getHrTables(userId), sport);
}

/**
 * The bpm limits for one zone, or null when the table leaves either bound open.
 * Null means "send the zone number and let the watch resolve it".
 */
function hrBandForZone(hrZones, zone) {
  if (!Array.isArray(hrZones)) return null;
  const z = hrZones.find((b) => Number(b.zone) === Number(zone));
  if (!z) return null;
  const min = Number(z.min);
  const max = z.max == null ? NaN : Number(z.max);
  return min > 0 && max > min ? { min: Math.round(min), max: Math.round(max) } : null;
}

/** The athlete's HR zones for a coach prompt, plus how the watches will use them. */
async function formatHrZonesForPrompt(userId) {
  const tables = await getHrTables(userId);
  const fmt = (zones) =>
    [...zones]
      .sort((a, b) => a.zone - b.zone)
      .map((z) => `Z${z.zone} ${z.min}-${z.max == null ? "max" : z.max} bpm`)
      .join(", ");

  const lines = [];
  const defaultZones = ownHrTable(tables, "default");
  if (defaultZones) lines.push(`- All sports: ${fmt(defaultZones)}`);
  for (const sport of ["Run", "Bike", "Swim"]) {
    if (!tables[sport]) continue;
    const zones = ownHrTable(tables, sport);
    lines.push(zones ? `- ${sport}: ${fmt(zones)}` : `- ${sport}: no personal zones (zone numbers only)`);
  }

  if (!lines.some((l) => l.includes("bpm"))) {
    return `No personal heart-rate zones set yet (only an estimate from max HR). Heart-rate steps go to the watch as a zone number and the watch applies its own zone settings. Refer to HR zones by number only; do not quote bpm ranges.`;
  }
  return `The athlete's own heart-rate zones (from their profile; a sport line overrides "All sports"):
${lines.join("\n")}
When a step targets heart rate, keep "target_type": "heart.rate.zone" with "zone": <1-5>. rooka sends that zone to the watch as these exact bpm limits instead of the watch's generic age-based zones, so a zone number means this athlete's bpm range. Whenever you name a HR zone in text or details, quote its bpm range from this table (e.g. "Z2 (132-145 bpm)"), never generic %-of-max-HR zones.`;
}

function deleteZones(userId, sport) {
  return new Promise((resolve) => {
    db.run(
      `DELETE FROM athlete_zones WHERE user_id = ? AND sport = ? AND sport != 'default'`,
      [userId, sport],
      () => resolve()
    );
  });
}

/** Seed the default tables after onboarding, so scoring works from day one. */
async function seedDefaultZones(userId) {
  const { hrZones, powerZones } = await resolveZonesForUser(userId, "default");
  if (hrZones) await saveZones(userId, "default", "hr", hrZones, "derived").catch(() => {});
  if (powerZones) await saveZones(userId, "default", "power", powerZones, "derived").catch(() => {});
  return { hrZones, powerZones };
}

/** Marks a max HR worked out from the birth year, so a measured or typed one is never replaced. */
const AGE_SOURCE = "birth year";

/**
 * Keeps the estimated max HR (220 - age) and the zones made from it in step with the athlete's age.
 * Leaves a max HR from anywhere else alone (except from the sources in "replaces"), and a zone
 * table the athlete made.
 * @returns {Promise<boolean>} whether anything changed
 */
async function refreshAgeEstimate(userId, { replaces = [] } = {}) {
  const user = await getUser(userId);
  const age = zones.ageFromDateOfBirth(user && user.date_of_birth);
  if (!zones.isUsableAge(age)) return false;
  const maxHr = zones.maxHrFromAge(age);
  const known = (await athleteFacts.listMetrics(userId)).filter((m) => m.key === "max_hr");
  if (known.some((m) => m.source !== AGE_SOURCE && !replaces.includes(m.source))) return false;
  if (known.length && known[0].source === AGE_SOURCE && Number(known[0].value) === maxHr) return false;
  await athleteFacts.setMetric(userId, "max_hr", String(maxHr), AGE_SOURCE);
  const table = (await getHrTables(userId)).default;
  if (table && table.source === "derived") {
    await saveZones(userId, "default", "hr", zones.buildHrZones(maxHr), "derived");
  }
  return true;
}

/** Daily: the athletes whose estimate moved with their age. */
async function refreshAgeEstimates() {
  const ids = await new Promise((resolve, reject) =>
    db.all(`SELECT id FROM users WHERE date_of_birth IS NOT NULL AND date_of_birth != ''`, [], (err, rows) =>
      err ? reject(err) : resolve(rows.map((r) => r.id))
    )
  );
  let changed = 0;
  for (const id of ids) {
    const did = await refreshAgeEstimate(id).catch((err) => {
      console.error(`[Zones] age estimate for user ${id} failed:`, err.message);
      return false;
    });
    if (did) changed++;
  }
  return changed;
}

module.exports = {
  refreshAgeEstimate,
  refreshAgeEstimates,
  normaliseMetricKey,
  getAthleteMetrics,
  resolveZonesForUser,
  resolvePaceZones,
  paceBandForZone,
  paceRangeText,
  formatPaceZonesForPrompt,
  saveZones,
  deleteZones,
  seedDefaultZones,
  resolveWatchHrZones,
  hrBandForZone,
  formatHrZonesForPrompt,
};
