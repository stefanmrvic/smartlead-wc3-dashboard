import os from "os";
// Local viewer server for a Warcraft III map.
//   node server.mjs [port] [path to .w3x]
// Serves index.html, the map archive, and game files under /game/<path>.
// Game files are looked up (case-insensitively) in the "assets" and "blp" folders next to the map first, then in ./gamedata,
// and as a last resort are pulled out of the local game install's archives and cached in ./gamedata.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(HERE, "gamedata");
const GAME = process.env.WC3_DIR || path.join(process.env.HOME, "Library/Application Support/CrossOver/Bottles/WC3 ROC/drive_c/Program Files (x86)/Warcraft III");
const ARCHIVES = ["War3Patch.mpq", "War3xLocal.mpq", "War3x.mpq", "War3.mpq"]; // highest priority first
const PORT = Number(process.argv[2] || process.env.PORT || 8791);
const MAP = path.resolve(process.argv[3] || process.env.WC3_MAP || path.join(GAME, "Maps/UndeadX08/UndeadX08.w3x"));
const ROOT = path.dirname(MAP);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };

// lower-cased relative path -> real file
const index = new Map();
function scan(dir, rel = "") {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isDirectory()) scan(path.join(dir, e.name), r);
    else if (!index.has(r.toLowerCase())) index.set(r.toLowerCase(), path.join(dir, e.name));
  }
}
scan(path.join(ROOT, "assets")); scan(path.join(ROOT, "blp")); scan(CACHE);

const require = createRequire(import.meta.url);
const loaded = [];
const missing = new Set();
function openArchive(bytes) {
  const { default: MpqArchive } = require("mdx-m3-viewer/dist/cjs/parsers/mpq/archive.js");
  const a = new MpqArchive();
  // The library uses the LAST archive header it finds; War3.mpq has other archives nested inside it.
  // Mask the nested headers (in this in-memory copy only) so the real one at the start is used.
  const isHeader = o => bytes[o] === 77 && bytes[o + 1] === 80 && bytes[o + 2] === 81 && bytes[o + 3] === 26;
  if (isHeader(0)) for (let o = 512; o < bytes.length; o += 512) if (isHeader(o)) bytes[o + 3] = 0;
  a.load(bytes, true);
  return a;
}
function archive(i) {
  if (loaded[i] === undefined) {
    const file = path.join(GAME, ARCHIVES[i]);
    try {
      loaded[i] = openArchive(new Uint8Array(fs.readFileSync(file)));
      console.log("opened", ARCHIVES[i]);
    } catch (e) { console.log("cannot open", file, e.message); loaded[i] = null; }
  }
  return loaded[i];
}

// ---- tileset layer ----
// The game keeps one small archive per tileset (I.mpq for Icecrown, W.mpq for Lordaeron Winter, ...) nested inside
// its main archives, and mounts the map's one on top of everything else. That is where the tileset's own cliff,
// tree, water and sky textures live; without it every map gets the generic Lordaeron grass-and-dirt cliffs.
const TILESET = (() => {
  try { const e = openArchive(new Uint8Array(fs.readFileSync(MAP))).get("war3map.w3e").bytes(); return String.fromCharCode(e[8]).toUpperCase(); }
  catch (e) { console.log("cannot read the map's tileset:", e.message); return null; }
})();
const TS_DIR = path.join(CACHE, "_tileset");
let tsArchives = null;
const tsIndex = new Map();
function tilesetArchives() {
  if (!tsArchives) {
    tsArchives = [];
    if (TILESET) for (const i of [2, 3]) { // War3x.mpq, then War3.mpq
      const cached = path.join(TS_DIR, `${TILESET}.${ARCHIVES[i]}`);
      try {
        let bytes = fs.existsSync(cached) ? new Uint8Array(fs.readFileSync(cached)) : null;
        if (!bytes) {
          const f = archive(i)?.get(`${TILESET}.mpq`); bytes = f && f.bytes();
          if (bytes) { fs.mkdirSync(TS_DIR, { recursive: true }); fs.writeFileSync(cached, bytes); }
        }
        if (bytes) { tsArchives.push(openArchive(new Uint8Array(bytes))); console.log(`opened tileset ${TILESET}.mpq from ${ARCHIVES[i]}`); }
      } catch (e) { console.log(`cannot open tileset ${TILESET}.mpq in ${ARCHIVES[i]}:`, e.message); }
    }
  }
  return tsArchives;
}
function fromTileset(key) {
  if (tsIndex.has(key)) return tsIndex.get(key);
  let out = null;
  const name = key.replace(/\//g, "\\");
  for (const a of tilesetArchives()) {
    let bytes = null;
    try { const f = a.get(name); bytes = f && f.bytes(); } catch (e) { console.log("read error", name, e.message); }
    if (bytes) {
      out = path.join(TS_DIR, TILESET, key);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, bytes);
      console.log("tileset", TILESET, "supplies", key);
      break;
    }
  }
  tsIndex.set(key, out);
  return out;
}
function fromGame(key) {
  if (missing.has(key)) return null;
  const name = key.replace(/\//g, "\\");
  for (let i = 0; i < ARCHIVES.length; i++) {
    let bytes = null;
    try { const f = archive(i)?.get(name); bytes = f && f.bytes(); } catch (e) { console.log("read error", name, e.message); }
    if (bytes) {
      const out = path.join(CACHE, key);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, bytes);
      index.set(key, out);
      console.log("extracted", key, "from", ARCHIVES[i]);
      return out;
    }
  }
  missing.add(key);
  console.log("MISSING", key);
  return null;
}

function send(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end("not found"); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" }).end(data);
  });
}

// The clients and how many campaigns each has running, from Smartlead. The API key is read here, on the server, from
// the .env file it already lives in (or SMARTLEAD_API_KEY / SMARTLEAD_ENV_FILE); it is never sent to the page or logged.
// Local settings (not in the repository): which clients are "mine", clients recognised by campaign name, and where the key is kept.
let CONFIG = {}; try { CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, "config.json"), "utf8")); } catch (e) {}
const KEY_FILE = process.env.SMARTLEAD_ENV_FILE || (CONFIG.smartleadEnvFile || "").replace(/^~/, os.homedir()) || path.join(HERE, ".env");
const plain = t => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, ""); let MINE = (CONFIG.myClients || []).map(plain); const isMine = c => MINE.some(k => plain(c.company).includes(k) || plain(c.name).includes(k));
// Demo data: made-up clients and numbers, for trying the viewer without a Smartlead account (open the page with ?demo=1).
const DEMO = (() => { let seed = 7; const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const firms = [["Meridian Logistics", "Daniel Hughes", 34], ["Carter & Lowe Recruitment", "Sophie Carter", 21], ["Ashford Legal", "James Whitmore", 14], ["Ledgerly", "Hannah Schmidt", 12], ["Oakwell Dental Group", "Dr. Rachel Moore", 9], ["Summit HR", "Michael Torres", 6], ["Clearview Analytics", "Emily Chen", 5], ["Harbour Street Studio", "Oliver Bennett", 3], ["PayBridge", "Laura Martins", 2], ["Northgate Insurance", "Peter Lang", 0], ["Brightside Marketing", "Anna Kowalski", 0]];
  const topics = ["CFOs, 50-200 staff", "Ops Directors UK", "Webinar no-shows", "Retail chains DACH", "Lapsed customers", "HR leads, SaaS", "Trade show follow-up", "Founders, Series A", "Agency owners US", "Finance teams, Nordics"], months = ["October", "November", "December"];
  let id = 1000; const numbers = new Map();
  const list = firms.map(([company, name, n], i) => ({ name, company, mine: i === 2 || i === 4 || i === 9, active: n, campaigns: Array.from({ length: n }, (_, k) => { const sent = 400 + Math.floor(r() * 9000), contacted = Math.floor(sent / (1 + Math.floor(r() * 3)));
    numbers.set(++id, { positive: Math.floor(contacted * r() * 0.03), sent, contacted, bounced: Math.floor(contacted * r() * 0.05) }); return { id, name: `${company.split(" ")[0]} | ${topics[(k + i) % topics.length]} | ${months[k % 3].slice(0, 3)} | V${1 + k % 3}` }; }) }));
  return { list, numbers }; })();

const UNATTACHED = CONFIG.unattachedClients || []; // [{ company, contact, campaignsStartWith }]
const COMPANY_FILE = path.join(HERE, "companies.json"); let companies = {}; try { companies = JSON.parse(fs.readFileSync(COMPANY_FILE, "utf8")); } catch (e) {}
let clientCache = null, waiting = [], running = 0;
const statCache = new Map(); // campaign id -> { at, promise }
function smartlead(p) { // one request to Smartlead, a few at a time so its rate limit is respected
  return new Promise((resolve, reject) => {
    waiting.push(async () => {
      try {
        const key = readKey();
        if (!key) throw new Error("no Smartlead API key found");
        for (let attempt = 0; ; attempt++) {
          const r = await fetch("https://server.smartlead.ai/api/v1" + p + (p.includes("?") ? "&" : "?") + "api_key=" + encodeURIComponent(key));
          if (r.status === 429 && attempt < 4) { await new Promise(w => setTimeout(w, 1500 * (attempt + 1))); continue; }
          if (!r.ok) throw new Error("Smartlead answered " + r.status + " for " + p);
          resolve(await r.json()); break;
        }
      } catch (e) { reject(e); }
    });
    pump();
  });
}
function pump() { while (running < 3 && waiting.length) { running++; waiting.shift()().finally(() => setTimeout(() => { running--; pump(); }, 300)); } }
// One campaign's numbers: positive replies (leads marked interested), emails sent, leads contacted and bounces.
function stat(id) {
  const had = statCache.get(id); if (had && Date.now() - had.at < 10 * 60 * 1000) return had.promise;
  const promise = smartlead(`/campaigns/${id}/analytics`).then(a => ({ positive: +(a.campaign_lead_stats && a.campaign_lead_stats.interested) || 0, sent: +a.sent_count || 0, contacted: +a.unique_sent_count || 0, bounced: +a.bounce_count || 0, company: a.client_company_name || null }));
  statCache.set(id, { at: Date.now(), promise }); promise.catch(() => statCache.delete(id)); return promise;
}
const total = list => list.reduce((t, s) => ({ positive: t.positive + s.positive, sent: t.sent + s.sent, contacted: t.contacted + s.contacted, bounced: t.bounced + s.bounced }), { positive: 0, sent: 0, contacted: 0, bounced: 0 });
async function clients() {
  if (clientCache && Date.now() - clientCache.at < 5 * 60 * 1000) return clientCache.list;
  const [people, campaigns] = await Promise.all([smartlead("/client/"), smartlead("/campaigns")]), active = new Map();
  for (const c of campaigns) if (c.status === "ACTIVE" && c.client_id != null) active.set(c.client_id, [...(active.get(c.client_id) || []), { id: c.id, name: c.name || "Campaign " + c.id }]);
  const any = new Map(); for (const c of campaigns) if (c.client_id != null && !any.has(c.client_id)) any.set(c.client_id, c.id); // any campaign will do to learn a client's company
  const list = await Promise.all(people.map(async c => {
    const own = (active.get(c.id) || []).sort((a, b) => a.name.localeCompare(b.name));
    const from = own.length ? own[0].id : any.get(c.id); let company = from ? await stat(from).then(s => s.company, () => null) : null;
    if (company) { if (companies[c.id] !== company) { companies[c.id] = company; fs.writeFileSync(COMPANY_FILE, JSON.stringify(companies, null, 1)); } } else company = companies[c.id] || null; // a failed lookup falls back on the name learnt before // the company behind the account, which only a campaign's statistics name
    return { name: c.name, company, active: own.length, campaigns: own };
  }));
  // Clients whose campaigns are not attached to a Smartlead client account: they are recognised by how their campaigns are named.
  for (const u of UNATTACHED) {
    const own = campaigns.filter(c => c.client_id == null && c.status === "ACTIVE" && (c.name || "").trim().toLowerCase().startsWith(String(u.campaignsStartWith).toLowerCase())).map(c => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name));
    list.push({ name: u.contact, company: u.company, active: own.length, campaigns: own });
  }
  for (const c of list) c.mine = isMine(c);
  list.sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
  clientCache = { at: Date.now(), list };
  for (const c of list) for (const k of c.campaigns) stat(k.id).catch(() => {}); // the rest are fetched ahead, so a click answers at once
  return list;
}
// KPIs: each client's leads emailed, emails sent or positive replies, this week or this month, against a target.
const KPI = { period: "week", metric: "leads", target: 500, targets: {}, ...(CONFIG.kpi || {}) };
const day = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function periodStart() { const d = new Date(); if (KPI.period === "month") d.setDate(1); else d.setDate(d.getDate() - (d.getDay() + 6) % 7); return day(d); } // the 1st, or Monday
const targetFor = c => { if (KPI.targets && c.name in KPI.targets) return +KPI.targets[c.name] || 0; const own = Object.entries(KPI.targets || {}).find(([k]) => plain(c.company).includes(plain(k)) || plain(c.name).includes(plain(k))); return own ? +own[1] : +KPI.target; };
let kpiCache = null, positiveNames = null;
// The key: from the environment, else the .env file named in the settings, else the .env beside this file (where the page's Connect step puts it).
function readKey() {
  if (process.env.SMARTLEAD_API_KEY) return process.env.SMARTLEAD_API_KEY;
  for (const f of [KEY_FILE, path.join(HERE, ".env")]) try { const k = ((fs.readFileSync(f, "utf8").match(/^SMARTLEAD_API_KEY=(.*)$/m) || [])[1] || "").trim().replace(/^["']|["']$/g, ""); if (k) return k; } catch (e) {}
  return "";
}
// Connect: the key typed into the page is tried against Smartlead and, if it works, kept in the .env beside this file. It is never sent back.
async function connect(body) {
  const key = String(body.key || "").trim(); if (!/^[\w-]{10,200}$/.test(key)) throw new Error("That does not look like a Smartlead API key.");
  const r = await fetch("https://server.smartlead.ai/api/v1/client/?api_key=" + encodeURIComponent(key)); if (!r.ok) throw new Error("Smartlead did not accept that key.");
  const file = path.join(HERE, ".env"); let text = ""; try { text = fs.readFileSync(file, "utf8"); } catch (e) {}
  text = /^SMARTLEAD_API_KEY=.*$/m.test(text) ? text.replace(/^SMARTLEAD_API_KEY=.*$/m, "SMARTLEAD_API_KEY=" + key) : text + (text && !text.endsWith("\n") ? "\n" : "") + "SMARTLEAD_API_KEY=" + key + "\n";
  fs.writeFileSync(file, text, { mode: 0o600 }); clientCache = null; kpiCache = null; return { ok: true };
}
// Positive replies in the period: leads who replied since it began and whose reply Smartlead has put in a category it counts as positive.
async function positive(id, from) {
  try {
    positiveNames = positiveNames || smartlead("/leads/fetch-categories").then(list => new Set(list.filter(c => c.sentiment_type === "positive").map(c => c.name)), () => new Set(["Interested", "Meeting Request"]));
    const good = await positiveNames, since = new Date(from + "T00:00:00").getTime(), leads = new Set();
    for (let offset = 0; offset < 2000; offset += 100) {
      const page = await smartlead(`/campaigns/${id}/statistics?email_status=replied&limit=100&offset=${offset}`), rows = page.data || [];
      for (const r of rows) if (good.has(r.lead_category) && r.reply_time && new Date(r.reply_time).getTime() >= since) leads.add(r.lead_email);
      if (rows.length < 100) break;
    }
    return leads.size;
  } catch (e) { return 0; }
}
async function kpi(demo) {
  const from = periodStart(), base = { period: KPI.period, metric: KPI.metric, from, configured: !!demo || !!KPI.configured };
  if (demo) return { ...base, clients: DEMO.list.filter(c => c.active).map((c, i) => { const target = 500 + (i % 3) * 250, value = demo === "hit" ? target + 1 + i % 4 : Math.round(target * [1.4, 0.6, 1.1, 0.3, 1.8, 0.9, 1.0, 0.2, 1.2][i % 9]); return { name: c.name, value, target, hit: value >= target }; }) };
  if (kpiCache && kpiCache.from === from && Date.now() - kpiCache.at < 10 * 60 * 1000) return kpiCache.result;
  const list = (await clients()).filter(c => c.active), to = day(new Date());
  const result = { ...base, clients: await Promise.all(list.map(async c => {
    const parts = await Promise.all(c.campaigns.map(k => KPI.metric === "positive" ? positive(k.id, from) : smartlead(`/campaigns/${k.id}/analytics-by-date?start_date=${from}&end_date=${to}`).then(a => KPI.metric === "sent" ? +a.sent_count || 0 : +a.unique_sent_count || 0, () => 0)));
    const value = parts.reduce((n, v) => n + v, 0), target = targetFor(c); return { name: c.name, value, target, hit: target > 0 && value >= target }; // a target of 0 means the client has no KPI
  })) };
  kpiCache = { at: Date.now(), from, result }; return result;
}
// The targets are set in the page on first use and kept in config.json.
function saveKpi(body) {
  const period = body.period === "month" ? "month" : "week", metric = ["leads", "sent", "positive"].includes(body.metric) ? body.metric : "leads", targets = {};
  for (const [name, n] of Object.entries(body.targets || {})) if (typeof name === "string" && name.length < 200 && Number.isFinite(+n) && +n >= 0) targets[name] = Math.round(+n);
  Object.assign(KPI, { period, metric, targets, configured: true }); kpiCache = null;
  let file = {}; try { file = JSON.parse(fs.readFileSync(path.join(HERE, "config.json"), "utf8")); } catch (e) {}
  if (Array.isArray(body.mine)) { file.myClients = body.mine.filter(n => typeof n === "string" && n.length < 200); MINE = file.myClients.map(plain); clientCache = null; } // which clients are "mine" is chosen on the same screen
  file.kpi = { period, metric, target: KPI.target, targets, configured: true }; fs.writeFileSync(path.join(HERE, "config.json"), JSON.stringify(file, null, 2));
  return { ok: true };
}
async function stats(query) {
  if (query.get("demo")) { if (query.get("id")) return DEMO.numbers.get(+query.get("id")); const c = DEMO.list.find(c => c.name === query.get("client")); return { ...total(c.campaigns.map(k => DEMO.numbers.get(k.id))), campaigns: c.campaigns.length }; }
  if (query.get("id")) return stat(+query.get("id"));
  const c = (await clients()).find(c => c.name === query.get("client")); if (!c) throw new Error("unknown client");
  return { ...total(await Promise.all(c.campaigns.map(k => stat(k.id)))), campaigns: c.campaigns.length };
}
http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (url === "/" || url === "/index.html") return send(res, path.join(HERE, "index.html"));
  if (url === "/viewer.min.js") return send(res, path.join(HERE, "node_modules/mdx-m3-viewer/dist/umd/viewer.min.js"));
  if (url === "/map.w3x") return send(res, MAP);
  if (url === "/mapname") return res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" }).end(path.basename(MAP, path.extname(MAP)));
  if (url === "/stats") return stats(new URL(req.url, "http://x").searchParams).then(v => res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" }).end(JSON.stringify(v)),
    e => res.writeHead(502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e.message || e) })));
  if (url === "/status") return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" }).end(JSON.stringify({ connected: !!readKey(), configured: !!KPI.configured }));
  if (url === "/connect" && req.method === "POST") {
    if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin || "") || !/json/.test(req.headers["content-type"] || "")) return res.writeHead(403).end();
    let text = ""; req.on("data", d => { text += d; if (text.length > 1e4) req.destroy(); });
    return req.on("end", () => Promise.resolve().then(() => connect(JSON.parse(text))).then(v => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(v)), e => res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e.message || e) }))));
  }
  if (url === "/kpi-config" && req.method === "POST") { // only the page itself may change the targets
    if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin || "") || !/json/.test(req.headers["content-type"] || "")) return res.writeHead(403).end();
    let text = ""; req.on("data", d => { text += d; if (text.length > 1e5) req.destroy(); });
    return req.on("end", () => { try { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(saveKpi(JSON.parse(text)))); } catch (e) { res.writeHead(400).end(); } });
  }
  if (url === "/kpi-config") return res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" }).end(JSON.stringify({ period: KPI.period, metric: KPI.metric, target: +KPI.target, targets: KPI.targets || {}, configured: !!KPI.configured }));
  if (url === "/kpi") return kpi(new URL(req.url, "http://x").searchParams.get("demo")).then(v => res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" }).end(JSON.stringify(v)),
    e => res.writeHead(502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e.message || e) })));
  if (url === "/clients") return (new URL(req.url, "http://x").searchParams.get("demo") ? Promise.resolve(DEMO.list) : clients()).then(list => res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" }).end(JSON.stringify(list)),
    e => res.writeHead(502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e.message || e) })));
  if (url.startsWith("/game/")) {
    const key = url.slice(6).replace(/\\/g, "/").toLowerCase();
    if (key.includes("..")) return res.writeHead(400).end();
    const file = fromTileset(key) || index.get(key) || fromGame(key);
    if (file) return send(res, file);
  }
  res.writeHead(404).end("not found");
}).listen(PORT, "127.0.0.1", () => console.log(`Map viewer for ${MAP} on http://127.0.0.1:${PORT}`));
