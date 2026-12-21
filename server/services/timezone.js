/**
 * Each athlete's own clock (ROO-10).
 *
 * The app sends the phone's IANA time zone in the X-App-Timezone header ("Europe/Lisbon",
 * "America/New_York"). auth.js keeps users.timezone up to date from it and puts the zone on
 * req.user.timezone. Whatever means "today" or "this morning" for one athlete asks this module:
 * the daily chat budget, the nutrition day and the morning message.
 *
 * Athletes without a stored zone (older apps, or no request since this shipped) stay on
 * Amsterdam time, as before.
 */

const DEFAULT_TIMEZONE = "Europe/Amsterdam";

// Validation asks Intl, which is slow-ish; remember the answers (capped: the header is
// untrusted, so a client could send any number of different strings).
const VALID_CACHE_MAX = 1000;
const validCache = new Map();

/** The canonical IANA name for a valid zone ("asia/tokyo" -> "Asia/Tokyo"), else null. */
function normalizeTimezone(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(raw)) return null;
  if (validCache.has(raw)) return validCache.get(raw);
  let zone = null;
  try {
    zone = new Intl.DateTimeFormat("en-US", { timeZone: raw }).resolvedOptions().timeZone || null;
  } catch (_) {
    zone = null;
  }
  if (validCache.size < VALID_CACHE_MAX) validCache.set(raw, zone);
  return zone;
}

/** The zone to use for an athlete: a user row, req.user, or a zone string. Amsterdam when unknown. */
function userTimezone(userOrZone) {
  const raw = typeof userOrZone === "string" ? userOrZone : userOrZone && userOrZone.timezone;
  return normalizeTimezone(raw) || DEFAULT_TIMEZONE;
}

const formatters = new Map();
function formatterFor(zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    });
    formatters.set(zone, f);
  }
  return f;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The wall clock in `zone` at `date`:
 * { day: "YYYY-MM-DD", hm: "HH:MM", weekday: 0-6 (Sunday 0), year, month, dayOfMonth, hour, minute, second }.
 */
function zonedParts(date = new Date(), zone = DEFAULT_TIMEZONE) {
  const p = Object.fromEntries(
    formatterFor(userTimezone(zone))
      .formatToParts(new Date(date))
      .map((x) => [x.type, x.value]),
  );
  const hour = Number(p.hour) % 24;
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    hm: `${String(hour).padStart(2, "0")}:${p.minute}`,
    weekday: WEEKDAYS.indexOf(p.weekday),
    year: Number(p.year),
    month: Number(p.month),
    dayOfMonth: Number(p.day),
    hour,
    minute: Number(p.minute),
    second: Number(p.second),
  };
}

/** "YYYY-MM-DD" in `zone`: the athlete's calendar day. */
const localDateString = (date = new Date(), zone = DEFAULT_TIMEZONE) => zonedParts(date, zone).day;

/** Minutes `zone` is ahead of UTC at `date` (Lisbon in winter 0, New York -300, Tokyo 540). */
function offsetMinutes(zone, date = new Date()) {
  const whole = new Date(Math.floor(new Date(date).getTime() / 1000) * 1000);
  const p = zonedParts(whole, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.dayOfMonth, p.hour, p.minute, p.second);
  return Math.round((asUtc - whole.getTime()) / 60000);
}

/** The moment `hm` ("04:00") on `day` happens in `zone`, as a Date. Daylight saving is accounted for. */
function zonedTimeToUtc(day, hm, zone = DEFAULT_TIMEZONE) {
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = hm.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  // The offset at the guess, then again at the result: right on both sides of a clock change.
  let t = wall - offsetMinutes(zone, new Date(wall)) * 60000;
  t = wall - offsetMinutes(zone, new Date(t)) * 60000;
  return new Date(t);
}

/** `day` plus `n` calendar days ("YYYY-MM-DD"). */
function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

module.exports = {
  DEFAULT_TIMEZONE,
  normalizeTimezone,
  userTimezone,
  zonedParts,
  localDateString,
  offsetMinutes,
  zonedTimeToUtc,
  addDays,
};
