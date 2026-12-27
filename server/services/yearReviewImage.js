/**
 * Draws the "year with rooka" image (1200 x 1800 PNG) from the numbers in yearReview.js.
 *
 * A fixed SVG template turned into a PNG by resvg: no AI, so every number is exact. The art is
 * the designer's dark sport art (assets/year-review, JPEGs of assets/images/placeholders), the
 * fonts are the app's own. Everything it needs is in server/assets.
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.join(__dirname, "../assets/year-review");
const FONT_FILES = [
  "PlusJakartaSans_500Medium.ttf",
  "PlusJakartaSans_700Bold.ttf",
  "PlusJakartaSans_800ExtraBold.ttf",
  "Rajdhani_700Bold.ttf",
].map((f) => path.join(ASSETS, "fonts", f));
const FONT = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: "Plus Jakarta Sans" };

const WIDTH = 1200;
const HEIGHT = 1800;
const LEFT = 80;
const RIGHT = 1120;
const NAVY = "#02021C";
const WHITE = "#F4F5FF";
const SOFT = "#AEB4DC";

// Lane colours, taken from the art. Navy text has to be readable on each of them.
const LANE_COLORS = {
  bike: "#12EBCB",
  run: "#FFA938",
  swim: "#6C86FF",
  strength: "#F4F5FF",
  mobility: "#C39BFF",
  walk: "#B7E26A",
  hike: "#8FD14F",
  rowing: "#4FC3FF",
  winter: "#BFE7FF",
  racquet: "#DDF25C",
  soccer: "#35D98B",
  basketball: "#FF8A5C",
  golf: "#6BE08A",
  combat: "#FF6B7A",
  fitness: "#FF8FBE",
  other: "#8D95C9",
};

// Loaded on first use, so a server without the package still starts.
const resvg = () => require("@resvg/resvg-js");

const cache = new Map();
function asset(name, read) {
  if (!cache.has(name)) cache.set(name, read(path.join(ASSETS, name)));
  return cache.get(name);
}
const logo = () => asset("logo.json", (f) => JSON.parse(fs.readFileSync(f, "utf8")));
const art = (name) => asset(`${name}.jpg`, (f) => fs.readFileSync(f).toString("base64"));

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function text(x, y, size, content, { family = "Plus Jakarta Sans", weight = 500, fill = WHITE, anchor = "start", spacing = 0, wordSpacing = 0 } = {}) {
  return `<text x="${x}" y="${y}" font-family="${family}" font-weight="${weight}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" letter-spacing="${spacing}" word-spacing="${wordSpacing}">${esc(content)}</text>`;
}
const NUM = { family: "Rajdhani", weight: 700 };
const TITLE = { weight: 800, spacing: -3, wordSpacing: 10 };

/** How wide a text comes out, in pixels. */
function textWidth(size, content, options) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="400">${text(0, 200, size, content, options)}</svg>`;
  const box = new (resvg().Resvg)(svg, { font: FONT }).getBBox();
  return box ? box.x + box.width : 0;
}

/** The largest size up to `size` at which every line fits in `max` pixels. */
function fitSize(lines, size, max, options) {
  const widest = Math.max(...lines.map((l) => textWidth(size, l, options)));
  return widest <= max ? size : Math.floor((size * max) / widest);
}

/** "We finished *203 workouts*." -> lines of { word, bold }, no line wider than `max`. */
function wrapRich(rich, size, max) {
  const words = rich.split("*").flatMap((part, i) =>
    part
      .split(/([ \n]+)/)
      .filter(Boolean)
      .map((word) => ({ word, bold: i % 2 === 1 })),
  );
  const space = textWidth(size, "a a") - textWidth(size, "aa");
  const lines = [[]];
  let used = 0;
  for (const w of words) {
    // A no-break space keeps a number with its unit, and isn't matched by the split below.
    const isSpace = /^[ \n]+$/.test(w.word);
    const width = isSpace ? space : textWidth(size, w.word, { weight: w.bold ? 700 : 500 });
    if (!isSpace && used + width > max && lines.at(-1).length) {
      lines.push([]);
      used = 0;
    }
    if (isSpace && !lines.at(-1).length) continue;
    lines.at(-1).push(isSpace ? { ...w, word: " " } : w);
    used += width;
  }
  return lines;
}

/**
 * @param {object} card
 *   art     file name in assets/year-review, without .jpg
 *   title   [line, line]
 *   totals  [{ value, label }], at most three
 *   lanes   [{ sport, name, minutes, time, distance }], longest first
 *   coach   sentence with *bold* parts
 *   since   "Together since 14 March 2026", or ""
 *   credit  "Garmin Forerunner 265" when Garmin data is in it (required by Garmin), or ""
 */
function buildSvg(card) {
  const coachLines = wrapRich(card.coach, 38, RIGHT - LEFT);
  // The art takes whatever height the lanes and the text leave over.
  const lanesHeight = card.lanes.length * 80;
  const totalsHeight = card.totals.length ? 104 : 0;
  const artHeight = 1198 - totalsHeight - lanesHeight - (coachLines.length - 1) * 54 + (card.lanes.length ? 0 : 16);
  const artTop = 300;
  const imageHeight = Math.max(artHeight, 600);
  // The subject stands about 68% across the art; keep it right of centre, without a gap on the left.
  const artX = Math.min(0, 850 - imageHeight * 2 * 0.68);

  let out = `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset=".12" stop-color="#fff"/><stop offset=".74" stop-color="#fff"/><stop offset=".97" stop-color="#000"/></linearGradient><mask id="art"><rect x="0" y="${artTop}" width="${WIDTH}" height="${artHeight}" fill="url(#fade)"/></mask><filter id="soft" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="16"/></filter></defs>`;
  out += `<rect width="${WIDTH}" height="${HEIGHT}" fill="${NAVY}"/>`;
  out += `<g mask="url(#art)"><image x="${artX}" y="${artTop}" width="${imageHeight * 2}" height="${imageHeight}" href="data:image/jpeg;base64,${art(card.art)}"/></g>`;

  const { mark, word, wordUnits } = logo();
  out += `<g transform="translate(${LEFT} 70) scale(.62)"><path fill="#38BDF8" fill-rule="evenodd" d="${mark}"/></g>`;
  out += `<g transform="translate(${LEFT + 58} 122) scale(${58 / wordUnits})"><path fill="${WHITE}" d="${word}"/></g>`;

  if (card.credit) out += text(RIGHT, 116, 28, card.credit, { anchor: "end", fill: SOFT });

  const titleSize = fitSize(card.title, 104, RIGHT - LEFT, TITLE);
  // Some art reaches behind the title: a soft dark patch keeps the second line readable.
  out += `<rect x="0" y="270" width="${LEFT + textWidth(titleSize, card.title[1], TITLE) + 30}" height="118" fill="${NAVY}" filter="url(#soft)"/>`;
  out += text(LEFT - 5, 262, titleSize, card.title[0], TITLE) + text(LEFT - 5, 262 + Math.round(titleSize * 1.06), titleSize, card.title[1], TITLE);

  let y = artTop + artHeight + 62;
  if (card.totals.length) {
    const columns = [LEFT, 470, 850];
    const size = fitSize(card.totals.map((t) => t.value), 128, 340, { ...NUM, spacing: -2 });
    card.totals.forEach((total, i) => {
      out += text(columns[i] - 3, y, size, total.value, { ...NUM, spacing: -2 });
      out += text(columns[i], y + 46, 32, total.label, { fill: SOFT });
    });
    y += 104;
  }

  // Lanes run in from the left edge; their length is the time spent, to scale.
  const longest = Math.max(1, ...card.lanes.map((l) => l.minutes));
  for (const lane of card.lanes) {
    const end = Math.max(30, (690 * lane.minutes) / longest);
    out += `<path d="M0 ${y}H${end + 22}L${end - 22} ${y + 70}H0Z" fill="${LANE_COLORS[lane.sport] || LANE_COLORS.other}"/>`;
    const inside = LEFT + textWidth(34, lane.name, { weight: 700 }) + 16 < end - 22;
    out += text(inside ? LEFT : end + 40, y + 47, 34, lane.name, { weight: 700, fill: inside ? NAVY : WHITE });
    out += text(920, y + 50, 48, lane.time, { ...NUM, anchor: "end" });
    if (lane.distance) out += text(RIGHT, y + 48, 34, lane.distance, { anchor: "end", fill: SOFT });
    y += 80;
  }

  y += card.lanes.length ? 76 : 60;
  for (const line of coachLines) {
    const spans = line.map((w) => (w.bold ? `<tspan fill="${WHITE}" font-weight="700">${esc(w.word)}</tspan>` : esc(w.word))).join("");
    out += `<text x="${LEFT}" y="${y}" font-family="Plus Jakarta Sans" font-size="38" font-weight="500" fill="${SOFT}" xml:space="preserve">${spans}</text>`;
    y += 54;
  }

  if (card.since) out += text(LEFT, 1728, 30, card.since, { fill: SOFT });
  out += text(RIGHT, 1728, 34, "rooka.io", { weight: 800, anchor: "end" });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">${out}</svg>`;
}

/** The image as a PNG buffer. Drawn off the main thread, so chats go on while images are made. */
async function renderCard(card) {
  const image = await resvg().renderAsync(buildSvg(card), { font: FONT });
  return image.asPng();
}

module.exports = { LANE_COLORS, ASSETS, textWidth, wrapRich, buildSvg, renderCard };
