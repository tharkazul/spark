/**
 * The races rooka suggests while an athlete types their goal. The list is server/data/races.csv,
 * which opens in any spreadsheet app; it is read once, when the server starts.
 *
 * A race without a date (not announced yet) or with a date in the past is still suggested, but
 * without a date: the athlete fills that in.
 */
const fs = require("fs");
const path = require("path");
const { EVENT_TYPES, todayStr } = require("./seasonPlan");

const FILE = path.join(__dirname, "..", "data", "races.csv");
const MAX_RESULTS = 6;

// What athletes type in the app's other languages, by the city name in the list.
const CITY_NAMES = {
  antwerp: "antwerpen anvers amberes antuerpia",
  athens: "athene athen atenas athenes",
  barcelona: "barcelone",
  berlin: "berlijn berlim",
  brussels: "brussel brussel bruxelles bruselas bruxelas",
  budapest: "boedapest budapeste",
  "cape town": "kaapstad kapstadt le cap ciudad del cabo cidade do cabo",
  chamonix: "montblanc",
  cologne: "keulen koln colonia",
  copenhagen: "kopenhagen kobenhavn copenhague",
  dublin: "dublijn",
  edinburgh: "edimbourg edimburgo",
  florence: "firenze florenz florencia",
  geneva: "geneve genf ginebra genebra",
  gothenburg: "goteborg gotenburg",
  hamburg: "hambourg hamburgo",
  hannover: "hanover",
  lisbon: "lisboa lissabon lisbonne",
  london: "londen londres",
  milan: "milano milaan mailand",
  munich: "munchen muenchen",
  "new york": "nyc nueva york nova york",
  paris: "parijs",
  prague: "praag prag praga",
  rome: "roma rom",
  seville: "sevilla",
  "the hague": "den haag",
  tokyo: "tokio toquio",
  valencia: "valence",
  venice: "venezia venetie venedig venecia veneza venise",
  vienna: "wien wenen vienne viena",
  warsaw: "warszawa warschau varsovie varsovia",
  zurich: "zuerich",
};

/** Lower case, without accents or punctuation: "Göteborgsvarvet" -> "goteborgsvarvet". */
function fold(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ø/g, "o")
    .replace(/ß/g, "ss")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9.]+/g, " ")
    .trim();
}

function parseCsv(text) {
  const src = text.replace(/^\ufeff/, "");
  const firstLine = src.split(/\r?\n/, 1)[0];
  // Some spreadsheet apps save with ";" instead of ",".
  const sep = firstLine.split(";").length > firstLine.split(",").length ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body
    .filter((r) => r.some((v) => v.trim()))
    .map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || "").trim()])));
}

/** Reads the list. Rows that can't be used are skipped and reported in `problems`. */
function loadRaces(file = FILE) {
  const problems = [];
  const races = [];
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  for (const r of parseCsv(fs.readFileSync(file, "utf8"))) {
    // rooka has no ultra plan yet, so an ultra gets the general one.
    const distances = [...new Set((r.Distances || "").split(",").map((d) => d.trim()).filter(Boolean).map((d) => (d === "ultra" ? "other" : d)))];
    const unknown = distances.filter((d) => !EVENT_TYPES[d]);
    const badDate = [r.Date, r["Last day"]].some((d) => d && !isDate(d)) || (r["Last day"] && !(r.Date && r["Last day"] >= r.Date));
    if (!r.Race || !distances.length || unknown.length || badDate) {
      problems.push(`${r.Race || "(no name)"}: ${unknown.length ? `unknown distance ${unknown.join(", ")}` : badDate ? "date not usable" : "name or distance missing"}`);
      continue;
    }
    const name = fold(r.Race);
    const city = fold(r.City);
    races.push({
      name: r.Race,
      city: r.City || null,
      country: r.Country || null,
      sport: r.Sport || null,
      distances,
      date: r.Date || null,
      lastDay: r["Last day"] || null,
      nameKey: name,
      // "L'Étape" is found as "letape" and as "l etape".
      words: `${name} ${fold(r.Race.replace(/['’`]/g, " "))} ${city} ${CITY_NAMES[city] || ""}`.split(" ").filter(Boolean),
    });
  }
  return { races, problems };
}

let cached = null;
function allRaces() {
  if (!cached) {
    try {
      const { races, problems } = loadRaces();
      if (problems.length) console.warn(`Race list: ${problems.length} rows skipped:`, problems.slice(0, 5).join("; "));
      cached = races;
    } catch (err) {
      console.error("Race list could not be read:", err.message);
      cached = [];
    }
  }
  return cached;
}

/** Races where every typed word starts a word of the name or city, best match first. */
function searchRaces(query, { races = allRaces(), today = todayStr(), limit = MAX_RESULTS } = {}) {
  const q = fold(query);
  if (q.replace(/ /g, "").length < 2) return [];
  // Small words ("de", "van", "of") don't have to be in the name.
  const all = q.split(" ");
  const kept = all.filter((w, i) => i === all.length - 1 || !/^(de|der|di|do|la|le|of|the|van|von|du|del|marathon|marato|maraton|maratona)$/.test(w));
  const tokens = kept.length ? kept : all;
  const wantsMarathon = all.some((w) => /^marat/.test(w));
  const score = (r) => (r.nameKey.startsWith(q) ? 0 : tokens.every((t) => r.nameKey.split(" ").some((w) => w.startsWith(t))) ? 1 : 2);
  return races
    .filter((r) => tokens.every((t) => r.words.some((w) => w.startsWith(t))))
    .map((r) => {
      const gone = !r.date || (r.lastDay || r.date) < today;
      return { r, date: gone ? null : r.date < today ? today : r.date, lastDay: gone ? null : r.lastDay, s: score(r) + (wantsMarathon && !r.distances.includes("marathon") ? 3 : 0) };
    })
    .sort((a, b) => a.s - b.s || (a.date || "9999").localeCompare(b.date || "9999") || a.r.name.localeCompare(b.r.name))
    .slice(0, limit)
    .map(({ r, date, lastDay }) => ({ name: r.name, city: r.city, country: r.country, sport: r.sport, distances: r.distances, date, lastDay }));
}

/** The race on the list with exactly this name, or null. */
function findRace(name) {
  const key = fold(name);
  return (key && allRaces().find((r) => r.nameKey === key)) || null;
}

module.exports = { searchRaces, findRace, loadRaces, fold };
