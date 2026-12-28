/**
 * Mock Wahoo Cloud API for local testing (no Wahoo account or bike computer needed).
 *
 *   node scripts/mock-wahoo.js             # listens on :4020
 *
 * Start the rooka server with:
 *   WAHOO_BASE=http://localhost:4020  WAHOO_CLIENT_ID=mock  WAHOO_CLIENT_SECRET=mock
 *   WAHOO_WEBHOOK_TOKEN=mock-token  WAHOO_USERS=all
 *   WAHOO_REDIRECT_URI=http://localhost:3010/wahooredirect   (the server's own port)
 *
 * It keeps to the documented rules that are easy to get wrong: a refresh ends the old tokens once
 * the new one is used, plans need external_id and provider_updated_at, workouts need all five
 * required fields. Used by test_wahoo.js too.
 */
const http = require("http");

const DAY = 24 * 3600 * 1000;
const FIT_EPOCH_SEC = 631065600;

/** A small FIT file: one session, its laps, and a GPS point (which rooka must never keep). */
function fitFile({ startMs, avgHr = 0xff, maxHr = 0xff, avgPower = 0xffff, laps = [] }) {
  const parts = [];
  const define = (local, message, fields) => {
    const b = Buffer.alloc(6 + fields.length * 3);
    b[0] = 0x40 | local;
    b.writeUInt16LE(message, 3);
    b[5] = fields.length;
    fields.forEach(([number, size], i) => b.set([number, size, size === 1 ? 0x02 : size === 2 ? 0x84 : 0x86], 6 + i * 3));
    parts.push(b);
  };
  const data = (local, fields, values) => {
    const b = Buffer.alloc(1 + fields.reduce((n, [, size]) => n + size, 0));
    b[0] = local;
    let at = 1;
    fields.forEach(([, size], i) => {
      b.writeUIntLE(values[i], at, size);
      at += size;
    });
    parts.push(b);
  };
  const start = Math.round(startMs / 1000) - FIT_EPOCH_SEC;
  const RECORD = [[253, 4], [0, 4], [1, 4]];
  define(0, 20, RECORD);
  data(0, RECORD, [start, 624000000, 58000000]);
  const LAP = [[2, 4], [7, 4], [8, 4], [9, 4], [15, 1], [16, 1], [19, 2]];
  define(1, 19, LAP);
  let at = start;
  for (const l of laps) {
    data(1, LAP, [at, l.sec * 1000, l.sec * 1000, l.meters * 100, l.hr || 0xff, l.maxHr || 0xff, l.watts || 0xffff]);
    at += l.sec;
  }
  const SESSION = [[2, 4], [16, 1], [17, 1], [20, 2]];
  define(2, 18, SESSION);
  data(2, SESSION, [start, avgHr, maxHr, avgPower]);
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head[0] = 12;
  head[1] = 0x10;
  head.writeUInt32LE(body.length, 4);
  head.write(".FIT", 8, "latin1");
  return Buffer.concat([head, body, Buffer.alloc(2)]);
}

function createMockWahoo({ userId = 60462 } = {}) {
  const state = {
    userId,
    workouts: new Map(),
    plans: new Map(),
    files: new Map(),
    tokens: new Map(), // access token -> { refresh, replaces }
    refreshTokens: new Set(),
    requests: [],
    nextId: 1000,
    permitted: true,
    rateLimited: false,
    base: "",
  };

  const issue = (replaces = null) => {
    const n = state.nextId++;
    state.tokens.set(`access-${n}`, { refresh: `refresh-${n}`, replaces });
    state.refreshTokens.add(`refresh-${n}`);
    return { access_token: `access-${n}`, refresh_token: `refresh-${n}`, token_type: "Bearer", expires_in: 7199, created_at: Math.floor(Date.now() / 1000) };
  };

  /** Adds a finished ride and returns the workout as the API shows it. */
  function addRide({ startMs, sec, meters = 0, name = "Cycling", typeId = 15, fit = null, workoutId = null, ...summary }) {
    const id = workoutId || state.nextId++;
    const known = state.workouts.get(String(id));
    let file = null;
    if (fit) {
      state.files.set(`/files/${id}.fit`, fitFile({ startMs, ...fit }));
      file = { url: `${state.base}/files/${id}.fit` };
    }
    const saved = new Date(startMs + sec * 1000).toISOString();
    const w = {
      starts: new Date(startMs).toISOString(),
      minutes: Math.round(sec / 60),
      name,
      plan_id: null,
      workout_token: `ELEMNT ${id}:0`,
      workout_type_id: typeId,
      ...known, // a planned session keeps its own time, name and token
      id,
      workout_summary: {
        id: id + 500000,
        name,
        distance_accum: String(meters),
        duration_active_accum: `${sec}.0`,
        duration_total_accum: `${sec}.0`,
        duration_paused_accum: "0.0",
        created_at: saved,
        updated_at: saved,
        ...summary,
        file,
      },
    };
    state.workouts.set(String(id), w);
    return w;
  }

  /** The webhook body Wahoo sends for a ride. */
  function webhookFor(w, token) {
    const { workout_summary: summary, ...workout } = w;
    return { event_type: "workout_summary", webhook_token: token, user: { id: state.userId }, workout_summary: { ...summary, workout } };
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://mock");
      const p = url.pathname;
      const form = Object.fromEntries(new URLSearchParams(raw));
      const json = (status, body) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };

      if (p === "/oauth/authorize") {
        const back = new URL(url.searchParams.get("redirect_uri"));
        const link = (params) => {
          const u = new URL(back);
          Object.entries({ ...params, state: url.searchParams.get("state") }).forEach(([k, v]) => u.searchParams.set(k, v));
          return u.toString().replace(/&/g, "&amp;");
        };
        res.writeHead(200, { "Content-Type": "text/html" });
        return res.end(`<meta name="viewport" content="width=device-width,initial-scale=1">
          <body style="font-family:sans-serif;text-align:center;padding:40px"><h2>Mock Wahoo</h2><p>Allow rooka?</p>
          <p><a href="${link({ code: "good-code" })}">Allow</a></p><p><a href="${link({ error: "access_denied" })}">Deny</a></p>`);
      }
      if (p === "/oauth/token") {
        if (!form.client_id || !form.client_secret) return json(401, { error: "invalid_client" });
        if (form.grant_type === "authorization_code") {
          if (form.code !== "good-code" || !form.redirect_uri) return json(400, { error: "invalid_grant", error_description: "The code is invalid." });
          state.permitted = true;
          return json(200, issue());
        }
        if (!state.permitted || !state.refreshTokens.has(form.refresh_token)) return json(400, { error: "invalid_grant", error_description: "The refresh token is invalid." });
        return json(200, issue(form.refresh_token));
      }
      if (p.startsWith("/files/")) {
        const file = state.files.get(p);
        res.writeHead(file ? 200 : 404);
        return res.end(file || "");
      }

      state.requests.push({ method: req.method, path: p + url.search, form });
      if (state.rateLimited) {
        res.writeHead(429, { "X-RateLimit-Reset": "120" });
        return res.end("");
      }
      const token = state.tokens.get(String(req.headers.authorization || "").replace("Bearer ", ""));
      if (!token || !state.permitted) return json(401, { error: "The access token is invalid" });
      if (token.replaces) {
        // First use of a new token ends the pair before it.
        state.refreshTokens.delete(token.replaces);
        for (const [k, t] of state.tokens) if (t.refresh === token.replaces) state.tokens.delete(k);
        token.replaces = null;
      }

      if (p === "/v1/user") return json(200, { id: state.userId, email: "rider@example.com", first: "Test", last: "Rider" });
      if (p === "/v1/permissions" && req.method === "DELETE") {
        state.permitted = false;
        for (const [k, w] of state.workouts) if (!w.workout_summary) state.workouts.delete(k);
        state.plans.clear();
        return json(200, { success: "Application has been revoked" });
      }

      const field = (kind) => {
        const out = {};
        for (const [k, v] of Object.entries(form)) {
          const m = k.match(/^(\w+)\[(\w+)\]$/);
          if (m && m[1] === kind) out[m[2]] = v;
        }
        return out;
      };
      const [, , kind, id] = p.split("/");
      if (kind === "workouts" && !id && req.method === "GET") {
        const per = Number(url.searchParams.get("per_page")) || 30;
        const page = Number(url.searchParams.get("page")) || 1;
        const list = [...state.workouts.values()].sort((a, b) => Date.parse(b.starts) - Date.parse(a.starts));
        return json(200, { workouts: list.slice((page - 1) * per, page * per), total: list.length, page, per_page: per, order: "descending", sort: "starts" });
      }
      if (kind === "workouts" || kind === "plans") {
        const store = state[kind];
        const f = field(kind.slice(0, -1));
        if (req.method === "POST") {
          const need = kind === "plans" ? ["file", "external_id", "provider_updated_at"] : ["name", "workout_token", "workout_type_id", "starts", "minutes"];
          const missing = need.filter((k) => !f[k]);
          if (missing.length) return json(422, { error: `missing ${missing.join(", ")}` });
          const made = { id: state.nextId++, ...f, ...(kind === "workouts" ? { workout_summary: null, workout_type_id: Number(f.workout_type_id) } : {}) };
          store.set(String(made.id), made);
          return json(201, made);
        }
        const item = store.get(id);
        if (!item) return json(404, { error: "Not found" });
        if (req.method === "PUT") Object.assign(item, f);
        if (req.method === "DELETE") {
          store.delete(id);
          return json(200, { success: true });
        }
        return json(200, item);
      }
      json(404, { error: "Not found" });
    });
  });

  return {
    state,
    addRide,
    webhookFor,
    listen: (port = 0) =>
      new Promise((resolve) =>
        server.listen(port, () => {
          state.base = `http://localhost:${server.address().port}`;
          resolve(state.base);
        }),
      ),
    close: () => server.close(),
  };
}

module.exports = { createMockWahoo, fitFile };

if (require.main === module) {
  const mock = createMockWahoo();
  mock.listen(Number(process.env.MOCK_WAHOO_PORT) || 4020).then((base) => {
    const at = (days, hour) => {
      const d = new Date(Date.now() - days * DAY);
      d.setHours(hour, 5, 0, 0);
      return d.getTime();
    };
    const laps = [1, 2, 3, 4].map((n) => ({ sec: 1200, meters: 10000 + n * 150, hr: 134 + n * 3, maxHr: 150 + n * 4, watts: 180 + n * 8 }));
    mock.addRide({ startMs: at(1, 9), sec: 4800, meters: 41500, name: "Morning ride", ascent_accum: "212.0", heart_rate_avg: "142.0", power_avg: "200.0", calories_accum: "910", fit: { avgHr: 142, maxHr: 168, avgPower: 200, laps } });
    mock.addRide({ startMs: at(3, 18), sec: 3600, meters: 0, name: "Indoor trainer", typeId: 61, heart_rate_avg: "138.0", power_avg: "185.0", fit: { avgHr: 138, maxHr: 161, avgPower: 185 } });
    mock.addRide({ startMs: at(9, 10), sec: 9000, meters: 78200, name: "Long ride", ascent_accum: "540.0", heart_rate_avg: "131.0" });
    console.log(`Mock Wahoo on ${base}`);
  });
}
