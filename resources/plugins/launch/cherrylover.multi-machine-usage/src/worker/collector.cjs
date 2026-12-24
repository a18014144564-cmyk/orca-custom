// 由 scripts/build.mjs 从 src/collect/ 打包生成，勿手改
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/collect/cli.mjs
var import_node_fs9 = require("node:fs");
var import_node_os4 = require("node:os");
var import_node_path12 = require("node:path");
var import_node_zlib = require("node:zlib");

// src/collect/main.mjs
var import_node_fs8 = require("node:fs");
var import_node_os3 = require("node:os");
var import_node_path11 = require("node:path");

// src/shared/cost.js
var totalOf = (v) => v[0] + v[1] + v[2] + v[3] + v[4];

// src/collect/orca-db.mjs
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");

// src/collect/util.mjs
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");
async function withDb(path, fn) {
  if (!(0, import_node_fs.existsSync)(path)) return null;
  const DatabaseSync = await sqlite();
  const dir2 = (0, import_node_fs.mkdtempSync)((0, import_node_path.join)((0, import_node_os.tmpdir)(), "oup-"));
  try {
    for (const ext of ["", "-wal", "-shm"]) if ((0, import_node_fs.existsSync)(path + ext)) (0, import_node_fs.copyFileSync)(path + ext, (0, import_node_path.join)(dir2, (0, import_node_path.basename)(path) + ext));
    const db = new DatabaseSync((0, import_node_path.join)(dir2, (0, import_node_path.basename)(path)));
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } catch {
    return null;
  } finally {
    (0, import_node_fs.rmSync)(dir2, { recursive: true, force: true });
  }
}
async function sqlite() {
  try {
    return (await import("node:sqlite")).DatabaseSync;
  } catch {
    throw Object.assign(new Error("no-sqlite"), { code: "no-sqlite" });
  }
}
async function withSnapshot(path, fn) {
  const DatabaseSync = await sqlite();
  const dir2 = (0, import_node_fs.mkdtempSync)((0, import_node_path.join)((0, import_node_os.tmpdir)(), "oup-"));
  try {
    const copy = (0, import_node_path.join)(dir2, "copy.db");
    snapshot(path, copy);
    const db = new DatabaseSync(copy);
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } catch (e) {
    throw Object.assign(new Error(`bad-db: ${e.message}`), { code: "bad-db" });
  } finally {
    (0, import_node_fs.rmSync)(dir2, { recursive: true, force: true });
  }
}
function snapshot(path, copy) {
  for (let left = 3; left; left--) {
    const before = (0, import_node_fs.statSync)(path);
    (0, import_node_fs.copyFileSync)(path, copy, import_node_fs.constants.COPYFILE_FICLONE);
    if ((0, import_node_fs.existsSync)(path + "-wal")) (0, import_node_fs.copyFileSync)(path + "-wal", copy + "-wal", import_node_fs.constants.COPYFILE_FICLONE);
    const after = (0, import_node_fs.statSync)(path);
    if (before.mtimeMs === after.mtimeMs && before.size === after.size) return;
    (0, import_node_fs.rmSync)(copy + "-wal", { force: true });
  }
  throw new Error("busy");
}
function walStamp(path) {
  const s = stat(path + "-wal");
  return s && s.size ? `${s.size}:${s.mtime}` : "";
}
function walk(dir2, keep, out = []) {
  let names;
  try {
    names = (0, import_node_fs.readdirSync)(dir2, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of names) {
    const p = (0, import_node_path.join)(dir2, d.name);
    if (d.isDirectory()) walk(p, keep, out);
    else if (keep(d.name)) out.push(p);
  }
  return out;
}
function subdirs(dir2) {
  try {
    return (0, import_node_fs.readdirSync)(dir2, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => (0, import_node_path.join)(dir2, d.name));
  } catch {
    return [];
  }
}
function stat(path) {
  try {
    const s = (0, import_node_fs.statSync)(path);
    return { size: s.size, mtime: Math.floor(s.mtimeMs) };
  } catch {
    return null;
  }
}
function readNewLines(path, offset, size) {
  if (size <= offset) return { lines: [], offset };
  const buf2 = Buffer.alloc(size - offset);
  const fd = (0, import_node_fs.openSync)(path, "r");
  try {
    (0, import_node_fs.readSync)(fd, buf2, 0, buf2.length, offset);
  } finally {
    (0, import_node_fs.closeSync)(fd);
  }
  const end = buf2.lastIndexOf(10);
  if (end < 0) return { lines: [], offset };
  return { lines: buf2.subarray(0, end).toString("utf8").split("\n"), offset: offset + end + 1 };
}
function json(line) {
  if (!line || line.charCodeAt(0) !== 123) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
var num = (v) => typeof v === "number" && v > 0 ? v : 0;
function firstLine(text) {
  if (typeof text !== "string") return null;
  const t = text.replace(/\s+/g, " ").trim();
  return !t || t[0] === "<" || t[0] === "[" ? null : t.slice(0, 80);
}
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  return content.filter((c) => c && c.type === "text").map((c) => c.text).join(" ");
}

// src/collect/orca-db.mjs
var ask = (path, fn) => withDb(path, fn).catch((e) => {
  if (e.code === "no-sqlite") return null;
  throw e;
});
function orcaDirs(home) {
  const dirs = [
    (0, import_node_path2.join)(home, "Library", "Application Support", "orca"),
    (0, import_node_path2.join)(home, ".config", "orca"),
    process.env.APPDATA && (0, import_node_path2.join)(process.env.APPDATA, "orca"),
    (0, import_node_path2.join)(home, ".orca")
  ];
  return dirs.filter((d) => d && (0, import_node_fs2.existsSync)((0, import_node_path2.join)(d, "agent-session-domain.db")));
}
async function sessionRecords(dir2) {
  const rows = await ask((0, import_node_path2.join)(dir2, "agent-session-domain.db"), (db) => db.prepare("select session_id, adopted_native_id as native, record_json from agent_session_records").all());
  return (rows || []).map((r) => {
    let o;
    try {
      o = JSON.parse(r.record_json);
    } catch {
      return null;
    }
    const chain = Array.isArray(o.providerHandleChain) ? o.providerHandleChain : [];
    const natives = new Set([r.native].filter(Boolean));
    for (const c of chain) for (const [k, v] of Object.entries(c && c.handle || {})) if (typeof v === "string" && k !== "provider" && k !== "leafUuid") natives.add(v);
    return {
      orcaId: r.session_id,
      provider: o.provider,
      model: o.options && o.options.model,
      name: o.conversationName || o.providerConversationTitle || null,
      home: o.accountHome && o.accountHome.path,
      natives: [...natives]
    };
  }).filter((r) => r && r.provider);
}
async function modelCatalog(dir2) {
  const rows = await ask((0, import_node_path2.join)(dir2, "agent-model-catalog.db"), (db) => db.prepare("select key, value from rows").all());
  const out = {};
  const zlib2 = await import("node:zlib");
  for (const r of rows || []) {
    try {
      const raw = String(r.value);
      const text = raw.startsWith("z1:") ? zlib2.zstdDecompressSync(Buffer.from(raw.slice(3), "base64")).toString("utf8") : raw;
      const models = (JSON.parse(text).discovered || {}).models || [];
      const id = String(r.key).split("\0")[0];
      const list = out[id] = out[id] || [];
      for (const [mid, label2] of models.map((m) => [modelId(m.id), m.label])) if (!list.some((x) => x[0] === mid)) list.push([mid, label2 || mid]);
    } catch {
    }
  }
  return out;
}
function modelId(id) {
  try {
    const pair = JSON.parse(id);
    return Array.isArray(pair) ? String(pair.at(-1)) : id;
  } catch {
    return id;
  }
}
async function bots(dir2, home) {
  const botDir = [(0, import_node_path2.join)(home, ".orca", "bots"), (0, import_node_path2.join)(dir2, "bots")].find((d) => (0, import_node_fs2.existsSync)(d));
  if (!botDir) return [];
  const list = [];
  for (const name of (0, import_node_fs2.readdirSync)(botDir)) {
    try {
      list.push(JSON.parse((0, import_node_fs2.readFileSync)((0, import_node_path2.join)(botDir, name, "bot.json"), "utf8")));
    } catch {
    }
  }
  if (!list.length) return [];
  const work = await ask((0, import_node_path2.join)(dir2, "bot-work.sqlite"), (db) => db.prepare("select bot_id, task_id, dispatch_id from bot_work").all()) || [];
  const assign = await ask((0, import_node_path2.join)(dir2, "orchestration.db"), (db) => db.prepare("select id, assignee_orca_session_id as s from dispatch_contexts where assignee_orca_session_id is not null").all()) || [];
  const byDispatch = new Map(assign.map((a) => [a.id, a.s]));
  return list.map((b) => {
    const mine = work.filter((w) => w.bot_id === b.id);
    return {
      id: b.id,
      name: b.name,
      agent: b.agent,
      tasks: new Set(mine.map((w) => w.task_id)).size,
      orcaSessions: [...new Set(mine.map((w) => byDispatch.get(w.dispatch_id)).filter(Boolean))]
    };
  });
}
async function readOrca(home) {
  const out = { dirs: [], records: [], catalog: {}, bots: [] };
  for (const dir2 of orcaDirs(home)) {
    out.dirs.push(dir2);
    out.records.push(...await sessionRecords(dir2));
    Object.assign(out.catalog, await modelCatalog(dir2));
    out.bots.push(...await bots(dir2, home));
  }
  return out;
}

// src/collect/orca-cli.mjs
var import_node_child_process = require("node:child_process");
var import_node_fs3 = require("node:fs");
var import_node_os2 = require("node:os");
var import_node_path3 = require("node:path");
var inApp = (dir2) => (0, import_node_path3.join)(dir2, "Applications", "Orca.app", "Contents", "Resources", "bin", "orca");
function orcaCli() {
  const candidates = [
    process.env.ORCA_CLI,
    process.resourcesPath && (0, import_node_path3.join)(process.resourcesPath, "bin", "orca"),
    inApp("/"),
    inApp((0, import_node_os2.homedir)()),
    (0, import_node_path3.join)((0, import_node_os2.homedir)(), ".orca", "cli", "bin", "orca")
    // 只装了远程运行时的机器
  ].filter(Boolean);
  return candidates.find((p) => (0, import_node_fs3.existsSync)(p)) || "orca";
}
function cliRun(args, { cli = orcaCli(), timeout = 6e4 } = {}) {
  return new Promise((resolve2, reject) => {
    (0, import_node_child_process.execFile)(cli, [...args, "--json"], { timeout, maxBuffer: 64 * 1024 * 1024, env: process.env }, (error, stdout) => {
      let out = null;
      try {
        out = JSON.parse(stdout);
      } catch {
      }
      if (out && out.ok) return resolve2(out.result);
      reject(new Error(out && out.error && out.error.message || error && error.message || "cli-failed"));
    });
  });
}

// src/collect/quota.mjs
var WINDOWS = ["session", "weekly", "fableWeekly", "monthly"];
var TIMEOUT_MS = 1e4;
var code = (v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(v) ? v : null;
var label = (v) => typeof v === "string" && /^[\p{L}\p{N} .:+/()_-]{1,40}$/u.test(v) ? v : null;
var finite = (v) => Number.isFinite(v) ? v : null;
function pickWindow(kind, w) {
  if (!w || finite(w.usedPercent) === null) return null;
  return { kind, name: kind === "bucket" ? label(w.name) : null, used: w.usedPercent, minutes: finite(w.windowMinutes), resetsAt: finite(w.resetsAt) };
}
var same = (a, b) => a.used === b.used && a.minutes === b.minutes && a.resetsAt === b.resetsAt;
function pickProvider(e) {
  const buckets = (Array.isArray(e.buckets) ? e.buckets : []).map((w) => pickWindow("bucket", w)).filter(Boolean);
  const plain = WINDOWS.map((k) => pickWindow(k, e[k])).filter((w) => w && !buckets.some((b) => same(b, w)));
  return {
    provider: code(e.provider),
    status: code(e.status) || "unavailable",
    failure: code(e.usageMetadata && e.usageMetadata.failureKind),
    updatedAt: finite(e.updatedAt),
    windows: [...plain, ...buckets]
  };
}
function pickQuota(result) {
  const all = Object.values(result && result.rateLimits || {});
  return all.filter((e) => e && typeof e === "object" && !Array.isArray(e) && code(e.provider) && "status" in e).map(pickProvider);
}
async function readQuota(run = cliRun) {
  try {
    return { at: Date.now(), error: null, items: pickQuota(await run(["account", "list"], { timeout: TIMEOUT_MS })) };
  } catch {
    return { at: Date.now(), error: "cli-failed", items: [] };
  }
}

// src/collect/readers/antigravity.mjs
var import_node_path4 = require("node:path");
var antigravity_default = {
  id: "antigravity",
  mode: "file",
  // Orca 自己开的 Antigravity 会话在 <Orca 数据目录>/agy-sessions/<账号>/conversations，文件名就是 Orca 记的原生 id
  defaultHomes: (home, orcaDirs2 = []) => [
    (0, import_node_path4.join)(home, ".gemini", "antigravity-cli"),
    (0, import_node_path4.join)(home, ".gemini", "antigravity"),
    ...orcaDirs2.flatMap((d) => subdirs((0, import_node_path4.join)(d, "agy-sessions")))
  ],
  files: (root) => walk((0, import_node_path4.join)(root, "conversations"), (n) => n.endsWith(".db")),
  async read(path, mtime) {
    const rows = await withDb(path, (db) => ({
      gens: db.prepare("select data from gen_metadata order by idx").all(),
      steps: safe(() => db.prepare("select metadata from steps order by idx").all(), [])
    }));
    const st = { sid: (0, import_node_path4.basename)(path, ".db"), proj: null, title: null, entries: [] };
    if (!rows) return st;
    const times = rows.steps.map((s) => seconds(s.metadata)).filter(Boolean).sort((a, b) => a - b);
    rows.gens.forEach((g, i) => {
      const one = first(fields(buf(g.data)), 1);
      if (!one) return;
      const f = fields(one);
      const u = fields(first(f, 4) || Buffer.alloc(0));
      const n = (k) => Number(first(u, k) || 0);
      const model = (first(f, 19) || Buffer.from("?")).toString("utf8");
      const at = times.length ? times[Math.round(i * (times.length - 1) / Math.max(1, rows.gens.length - 1))] * 1e3 : mtime;
      st.entries.push([null, at, model, n(2) + n(10), n(3) + n(9), n(5), 0, 0]);
    });
    return st;
  }
};
function buf(v) {
  return Buffer.isBuffer(v) ? v : Buffer.from(v || []);
}
function safe(fn, dflt) {
  try {
    return fn();
  } catch {
    return dflt;
  }
}
function varint(b, i) {
  let r = 0, mul = 1;
  for (; ; ) {
    if (i >= b.length) throw new Error("eof");
    const c = b[i++];
    r += (c & 127) * mul;
    mul *= 128;
    if (c < 128) return [r, i];
  }
}
function fields(b) {
  const out = [];
  let i = 0;
  try {
    while (i < b.length) {
      let k, v;
      [k, i] = varint(b, i);
      const w = k % 8;
      if (w === 0) [v, i] = varint(b, i);
      else if (w === 2) {
        let l;
        [l, i] = varint(b, i);
        v = b.subarray(i, i + l);
        i += l;
      } else if (w === 1) {
        v = null;
        i += 8;
      } else if (w === 5) {
        v = null;
        i += 4;
      } else break;
      if (i > b.length) break;
      out.push([Math.floor(k / 8), v]);
    }
  } catch {
  }
  return out;
}
function first(list, f) {
  const x = list.find((e) => e[0] === f);
  return x ? x[1] : void 0;
}
function seconds(meta2) {
  const one = first(fields(buf(meta2)), 1);
  const s = one && first(fields(one), 1);
  return typeof s === "number" && s > 15e8 && s < 25e8 ? s : 0;
}

// src/collect/readers/claude.mjs
var import_node_path5 = require("node:path");
var claude_default = {
  id: "claude",
  mode: "lines",
  defaultHomes: (home) => [process.env.CLAUDE_CONFIG_DIR, (0, import_node_path5.join)(home, ".claude")],
  files: (root) => walk((0, import_node_path5.join)(root, "projects"), (n) => n.endsWith(".jsonl")),
  parse(lines, st) {
    for (const line of lines) {
      if (!line.includes('"usage"') && st.title) {
        if (!st.proj && line.includes('"cwd"')) meta(json(line), st);
        continue;
      }
      const o = json(line);
      if (!o) continue;
      meta(o, st);
      const m = o.message;
      const u = o.type === "assistant" && m && m.usage;
      if (!u) continue;
      const cc = u.cache_creation || {};
      const cw1h = num(cc.ephemeral_1h_input_tokens);
      const cw5 = cc.ephemeral_5m_input_tokens !== void 0 ? num(cc.ephemeral_5m_input_tokens) : num(u.cache_creation_input_tokens) - cw1h;
      st.entries.push([`${m.id}:${o.requestId}`, Date.parse(o.timestamp), m.model, num(u.input_tokens), num(u.output_tokens), num(u.cache_read_input_tokens), cw5, cw1h]);
    }
  }
};
function meta(o, st) {
  if (!o) return;
  if (!st.sid && o.sessionId) st.sid = o.sessionId;
  if (!st.proj && o.cwd) st.proj = o.cwd;
  if (!st.title && o.type === "user" && o.message) st.title = firstLine(textOf(o.message.content));
}

// src/collect/readers/codex.mjs
var import_node_path6 = require("node:path");
var codex_default = {
  id: "codex",
  mode: "lines",
  defaultHomes: (home) => [process.env.CODEX_HOME, (0, import_node_path6.join)(home, ".codex")],
  files: (root) => [...walk((0, import_node_path6.join)(root, "sessions"), isRollout), ...walk((0, import_node_path6.join)(root, "archived_sessions"), isRollout)],
  choose: oneEach,
  parse(lines, st) {
    for (const line of lines) {
      const o = json(line);
      const p = o && o.payload;
      if (!p) continue;
      if (o.type === "session_meta") {
        st.sid = st.sid || p.id;
        st.proj = st.proj || p.cwd;
      } else if (o.type === "turn_context") st.model = p.model || st.model;
      else if (p.type === "user_message" && !st.title) st.title = firstLine(p.message);
      else if (p.type === "token_count") delta(o, p, st);
    }
  }
};
function isRollout(name) {
  return /^rollout-.*\.jsonl(\.zst)?$/.test(name);
}
function oneEach(files) {
  const kept = /* @__PURE__ */ new Map();
  for (const f of files) {
    const name = (0, import_node_path6.basename)(f).replace(/\.zst$/, "");
    kept.set(name, kept.has(name) ? current(kept.get(name), f) : f);
  }
  return [...kept.values()];
}
function current(a, b) {
  const [sa, sb] = [stat(a), stat(b)];
  if (!sa || !sb) return sa ? a : b;
  const [za, zb] = [a, b].map((f) => f.endsWith(".zst"));
  if (za === zb) return sb.size > sa.size ? b : a;
  const [plain, zst, sp, sz] = za ? [b, a, sb, sa] : [a, b, sa, sb];
  return sz.size > 0 && sz.mtime > sp.mtime ? zst : plain;
}
function delta(o, p, st) {
  const t = p.info && p.info.total_token_usage;
  if (!t) return;
  const cached = num(t.cached_input_tokens);
  const cur = [num(t.input_tokens) - cached, num(t.output_tokens), cached];
  const last = st.last || [0, 0, 0];
  const d = cur.map((v, i) => Math.max(0, v - last[i]));
  st.last = cur;
  if (d[0] + d[1] + d[2] > 0) st.entries.push([null, Date.parse(o.timestamp), st.model || "?", d[0], d[1], d[2], 0, 0]);
}

// src/collect/readers/dsh.mjs
var import_node_fs5 = require("node:fs");
var import_node_path7 = require("node:path");

// src/collect/zstd.mjs
var import_node_child_process2 = require("node:child_process");
var import_node_fs4 = require("node:fs");
var import_node_string_decoder = require("node:string_decoder");
var zlib = __toESM(require("node:zlib"), 1);
var COMMANDS = ["/opt/homebrew/bin/zstd", "/usr/local/bin/zstd", "/usr/bin/zstd", "/bin/zstd"];
var MAX_LINE = 16 * 1024 * 1024;
var failed = (code2) => Object.assign(new Error(code2), { code: code2 });
var command = () => COMMANDS.find((p) => (0, import_node_fs4.existsSync)(p)) || "zstd";
function unzstd(buf2, each, native = zlib.zstdDecompressSync) {
  if (!buf2.length) return "";
  if (native) {
    try {
      return each(buf2).map((b) => native(b).toString("utf8")).join("");
    } catch {
      throw failed("bad-zstd");
    }
  }
  const r = (0, import_node_child_process2.spawnSync)(command(), ["-dcq"], { input: buf2, maxBuffer: 1024 * 1024 * 1024 });
  if (r.error) throw failed(r.error.code === "ENOENT" ? "no-zstd" : "bad-zstd");
  if (r.status) throw failed("bad-zstd");
  return r.stdout.toString("utf8");
}
async function zstdLines(path, onLines, { native = zlib.createZstdDecompress, cli = command() } = {}) {
  const lines = splitter(onLines);
  for await (const chunk of native ? viaNode(path, native) : viaCommand(path, cli)) lines.push(chunk);
  lines.end();
}
async function* viaNode(path, create) {
  const file = (0, import_node_fs4.createReadStream)(path);
  const out = create();
  file.on("error", (e) => out.destroy(e));
  try {
    yield* file.pipe(out);
  } catch {
    throw failed("bad-zstd");
  } finally {
    file.destroy();
  }
}
async function* viaCommand(path, cli) {
  const p = (0, import_node_child_process2.spawn)(cli, ["-dcq", "--", path], { stdio: ["ignore", "pipe", "ignore"] });
  const done = new Promise((resolve2) => {
    p.on("error", (e) => resolve2(e.code === "ENOENT" ? "no-zstd" : "bad-zstd"));
    p.on("close", (code2) => resolve2(code2 ? "bad-zstd" : null));
  });
  try {
    yield* p.stdout;
  } finally {
    p.kill();
  }
  const why = await done;
  if (why) throw failed(why);
}
function splitter(onLines) {
  const text = new import_node_string_decoder.StringDecoder("utf8");
  let rest = "";
  let skipping = false;
  return {
    push(chunk) {
      const parts = (rest + text.write(chunk)).split("\n");
      rest = parts.pop();
      if (skipping && parts.length) {
        parts.shift();
        skipping = false;
      }
      if (skipping || rest.length > MAX_LINE) {
        rest = "";
        skipping = true;
      }
      if (parts.length) onLines(parts);
    },
    end() {
      if (rest && !skipping) onLines([rest]);
    }
  };
}

// src/collect/readers/dsh.mjs
var isLog = (name) => /^session(\.v\d+)?\.jsonl(\.zstd)?$/.test(name);
var WANTED = /^\{"type":\s?"(session|session\/title|user\/message|assistant\/message|compaction\/summary)"/;
var dsh_default = {
  id: "dsh",
  mode: "lines",
  defaultHomes: (home) => [process.env.DSH_HOME, (0, import_node_path7.join)(home, ".dsh")],
  files: (root) => walk((0, import_node_path7.join)(root, "sessions"), isLog),
  readNew: (path, offset, size) => path.endsWith(".zstd") ? readNewFrames(path, offset, size) : readNewLines(path, offset, size),
  parse(lines, st) {
    for (const line of lines) if (WANTED.test(line)) take(json(line), st);
  }
};
function readNewFrames(path, offset, size) {
  const buf2 = Buffer.alloc(Math.max(0, size - offset));
  const fd = (0, import_node_fs5.openSync)(path, "r");
  try {
    (0, import_node_fs5.readSync)(fd, buf2, 0, buf2.length, offset);
  } finally {
    (0, import_node_fs5.closeSync)(fd);
  }
  if (offset && buf2.length > 4 && !isFrame(buf2, 0)) return readNewFrames(path, 0, size);
  let at = 0;
  for (let end; end = frameEnd(buf2, at); at = end) ;
  return { lines: unzstd(buf2.subarray(0, at), frames).split("\n").filter(Boolean), offset: offset + at };
}
function frames(buf2) {
  const out = [];
  for (let at = 0, end; end = frameEnd(buf2, at); at = end) if (buf2.readUInt32LE(at) === ZSTD) out.push(buf2.subarray(at, end));
  return out;
}
var ZSTD = 4247762216;
var isSkip = (magic) => magic >= 407710288 && magic <= 407710303;
var isFrame = (b, at) => b.readUInt32LE(at) === ZSTD || isSkip(b.readUInt32LE(at));
function frameEnd(b, at) {
  if (at + 8 > b.length || !isFrame(b, at)) return 0;
  if (isSkip(b.readUInt32LE(at))) return within(b, at + 8 + b.readUInt32LE(at + 4));
  const flags = b[at + 4];
  const single = flags >> 5 & 1;
  let p = at + 5 + (single ? 0 : 1) + [0, 1, 2, 4][flags & 3] + [single, 2, 4, 8][flags >> 6];
  for (let last = 0; !last; ) {
    if (p + 3 > b.length) return 0;
    const head = b.readUIntLE(p, 3);
    last = head & 1;
    p += 3 + ((head >> 1 & 3) === 1 ? 1 : head >> 3);
  }
  return within(b, p + (flags >> 2 & 1) * 4);
}
var within = (b, end) => end <= b.length ? end : 0;
function take(o, st) {
  if (!o) return;
  if (o.type === "session") return st.main === void 0 ? header(o, st) : void 0;
  const d = o.data || {};
  if (o.type === "session/title") st.title = firstLine(d.title) || st.title;
  else if (o.type === "user/message") st.title = st.title || (fromUser(d) ? firstLine(textOf(d.content)) : null);
  else if (d.usage) usage(o, d, st);
}
function header(o, st) {
  const sub = o.origin === "subagent" || o.delegationDepth > 0;
  Object.assign(st, { sid: o.id, at: num(o.createdAt), proj: o.cwd, main: !sub, parent: sub ? o.parentSession : null });
}
var fromUser = (d) => !d.source || !d.source.kind || d.source.kind === "user";
function usage(o, d, st) {
  const u = d.usage;
  const id = d.compactionId || d.message && d.message.id;
  const model = d.model || d.message && d.message.source && d.message.source.model;
  st.entries.push([id ? `dsh:${id}` : null, o.time, model || "?", num(u.inputTokens), num(u.outputTokens), num(u.cacheReadTokens), num(u.cacheWriteTokens), 0]);
}

// src/collect/readers/opencode.mjs
var import_node_fs6 = require("node:fs");
var import_node_path8 = require("node:path");
var DB = /^opencode(-[\w.-]*)?\.db$/;
var DEFAULT_TITLE = /^(New|Child) session - \d{4}-/;
var opencode_default = {
  id: "opencode",
  aliases: ["opencode2"],
  // Orca 的会话记录里，OpenCode 2 是另一个 id，数据在同一个库
  mode: "file",
  // OPENCODE_DB 可以把库指到别处；Orca 里加的 OpenCode 账号各有一份数据目录
  defaultHomes: (home, orcaDirs2 = []) => {
    const data = [process.env.XDG_DATA_HOME, (0, import_node_path8.join)(home, ".local", "share")].filter(Boolean).map((d) => (0, import_node_path8.join)(d, "opencode"));
    const accounts = orcaDirs2.flatMap((d) => subdirs((0, import_node_path8.join)(d, "managed-data-accounts", "opencode"))).map((d) => (0, import_node_path8.join)(d, "data", "opencode"));
    return [...data, ...accounts, customDb(data[0])];
  },
  files: databases,
  stamp: walStamp,
  // 新写的先进 -wal，主文件的大小和时间都不变
  read: (path) => withSnapshot(path, readAll),
  settle
};
function customDb(data) {
  const file = (process.env.OPENCODE_DB || "").trim();
  if (!file || file === ":memory:") return null;
  return (0, import_node_path8.isAbsolute)(file) ? file : (0, import_node_path8.resolve)(data, file);
}
function databases(root) {
  try {
    if ((0, import_node_fs6.statSync)(root).isFile()) return [root];
    return (0, import_node_fs6.readdirSync)(root).filter((n) => DB.test(n)).sort().map((n) => (0, import_node_path8.join)(root, n));
  } catch {
    return [];
  }
}
function readAll(db) {
  const columns = (table) => new Set(db.prepare(`pragma table_info(${table})`).all().map((c) => c.name));
  const has = Object.fromEntries(["session_v2", "session", "session_message", "message"].map((t) => [t, columns(t)]));
  if (!has.session_message.size && !has.message.size) {
    if (!db.prepare("select count(*) as n from sqlite_master").get().n) return [];
    throw new Error("unknown schema");
  }
  const sessions = /* @__PURE__ */ new Map();
  for (const table of ["session_v2", "session"]) for (const s of sessionRows(db, table, has[table])) if (!sessions.has(s.id)) sessions.set(s.id, blank(s));
  const seen = /* @__PURE__ */ new Set();
  for (const table of ["session_message", "message"]) {
    for (const row of has[table].size ? messageRows(db, table) : []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      if (!sessions.has(row.sid)) sessions.set(row.sid, blank({ id: row.sid }));
      const st = sessions.get(row.sid);
      const entry = entryOf(row, st);
      if (entry) st.entries.push(entry);
    }
  }
  return [...sessions.values()].filter((st) => st.entries.length).map(({ model, ...st }) => st);
}
var FIELDS = ["id", "parent_id", "title", "directory", "time_created", "model"];
function sessionRows(db, table, has) {
  if (!has.has("id")) return [];
  return db.prepare(`select ${FIELDS.map((f) => has.has(f) ? f : `null as ${f}`).join(", ")} from ${table}`).all();
}
function blank(s) {
  return {
    sid: s.id,
    at: num(s.time_created),
    proj: s.directory || null,
    title: DEFAULT_TITLE.test(s.title || "") ? null : s.title || null,
    main: !s.parent_id,
    parent: s.parent_id || null,
    model: parse(s.model),
    entries: []
  };
}
var PARTS = ["$.tokens", "$.time.created", "$.model", "$.providerID", "$.modelID"].map((p) => `'${p}'`).join(", ");
function messageRows(db, table) {
  const which = table === "message" ? "json_extract(data, '$.role') = 'assistant'" : "type in ('assistant', 'compaction')";
  return db.prepare(`select id, session_id as sid, time_created as at, case when json_valid(data) then json_extract(data, ${PARTS}) end as parts
    from ${table} where case when json_valid(data) then ${which} end order by time_created, id`).all();
}
function entryOf(row, st) {
  const [tokens, created, model, providerID, modelID] = parse(row.parts) || [];
  if (!tokens) return null;
  const cache = tokens.cache || {};
  const v = [num(tokens.input), num(tokens.output) + num(tokens.reasoning), num(cache.read), num(cache.write), 0];
  return v.some(Boolean) ? [row.id, num(created) || num(row.at), modelOf(modelID ? { providerID, modelID } : model || st.model), ...v] : null;
}
function parse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
function modelOf(m) {
  const id = m && (m.id || m.modelID);
  return !id ? "?" : m.providerID ? `${m.providerID}/${id}` : id;
}
function settle(sessions) {
  const first2 = /* @__PURE__ */ new Map();
  for (const st of [...sessions].sort((a, b) => a.at - b.at)) {
    st.entries = st.entries.map((e) => {
      const print = e.slice(1).join("|");
      const old = first2.get(print);
      if (!old) first2.set(print, { id: e[0], sid: st.sid });
      return old && old.sid !== st.sid && !st.parent ? [old.id, ...e.slice(1)] : e;
    });
  }
}

// src/collect/readers/pi.mjs
var import_node_path9 = require("node:path");
var pi_default = {
  id: "pi",
  mode: "lines",
  defaultHomes: (home) => [(0, import_node_path9.join)(home, ".pi")],
  files: (root) => walk(root, (n) => n.endsWith(".jsonl")),
  parse(lines, st) {
    for (const line of lines) {
      const o = json(line);
      if (!o) continue;
      if (o.type === "session" && o.cwd) st.proj = st.proj || o.cwd;
      if (o.type === "session" && o.id) st.sid = st.sid || o.id;
      const m = o.message;
      if (!m) continue;
      if (m.role === "user" && !st.title) st.title = firstLine(textOf(m.content));
      const u = m.usage;
      if (!u) continue;
      st.entries.push([null, Date.parse(o.timestamp), m.model || "?", num(u.input), num(u.output), num(u.cacheRead), num(u.cacheWrite), 0]);
    }
  }
};

// src/collect/readers/index.mjs
var READERS = Object.fromEntries([claude_default, codex_default, pi_default, antigravity_default, dsh_default, opencode_default].map((r) => [r.id, r]));
var ALIAS = Object.fromEntries(Object.values(READERS).flatMap((r) => (r.aliases || []).map((a) => [a, r.id])));

// src/collect/unread.mjs
var import_node_fs7 = require("node:fs");
var import_node_path10 = require("node:path");
var JSONL = /\.jsonl$/;
var RULES = {
  hermes: [[".hermes", 0, /^state\.db$/], [".hermes/profiles", 1, /\/state\.db$/]],
  grok: [[".grok/sessions", 2, /\/summary\.json$/], [".grok/agent-host/projects", 3, /\/agent-transcripts\/.+\.jsonl$/], [".grok/agent-host-daemon/projects", 3, /\/agent-transcripts\/.+\.jsonl$/]],
  kiro: [[".kiro/sessions/cli", 0, /\.json$/], [".kiro/sessions", 2, /\/sess_[^/]+\/session\.json$/]],
  gemini: [[".gemini/tmp", 2, /\/chats\/[^/]+\.jsonl?$/]],
  copilot: [[".copilot/session-state", 3, JSONL]],
  cursor: [[".cursor/projects", 4, /\/agent-transcripts\/.+\.jsonl$/]],
  qoder: [[".qoder/projects", 2, JSONL]],
  codebuddy: [[".codebuddy/projects", 2, JSONL]],
  omp: [[".omp/agent/sessions", 2, JSONL]],
  "prime-agent": [[".prime/agent/sessions", 2, JSONL]],
  openclaw: [[".openclaw/agents", 2, /\/sessions\/[^/]+\.jsonl$/], [".clawdbot/agents", 2, /\/sessions\/[^/]+\.jsonl$/]],
  devin: [[".local/share/devin/cli/transcripts", 2, /\.json$/], [".local/share/devin/cli/agent_logs", 2, /\.json$/]],
  droid: [[".factory/sessions", 2, JSONL], [".factory/projects", 2, JSONL]],
  cline: [[".cline/data/sessions", 1, /^([^/]+)\/\1\.json$/]],
  kimi: [[".kimi-code/sessions", 3, /(^|\/)session_[^/]+\/state\.json$/]],
  muse: [[".local/share/muse/sessions", 4, /(^|\/)session\.jsonl$/]],
  zcode: [[".zcode/cli/db", 0, /^db\.sqlite$/]],
  jcode: [[".jcode/sessions", 0, /^session_.+\.json$/]],
  rovo: [[".rovodev/sessions", 2, /\/metadata\.json$/]]
};
function unreadTools(home, known) {
  const out = {};
  for (const [id, rules] of Object.entries(RULES)) {
    if (known[id]) continue;
    const last = Math.max(0, ...rules.map(([dir2, depth, like]) => newest((0, import_node_path10.join)(home, dir2), depth, like, "")));
    if (last) out[id] = last;
  }
  return out;
}
function newest(dir2, depth, like, prefix) {
  let list;
  try {
    list = (0, import_node_fs7.readdirSync)(dir2, { withFileTypes: true });
  } catch {
    return 0;
  }
  let last = 0;
  for (const d of list) {
    const rel = prefix + d.name;
    if (d.isDirectory()) {
      if (depth > 0) last = Math.max(last, newest((0, import_node_path10.join)(dir2, d.name), depth - 1, like, `${rel}/`));
    } else if (like.test(rel)) last = Math.max(last, touched((0, import_node_path10.join)(dir2, d.name)));
  }
  return last;
}
function touched(path) {
  const s = stat(path);
  return !s ? 0 : s.mtime > Date.now() ? 1 : s.mtime;
}

// src/collect/main.mjs
var CACHE_VERSION = 1;
var MIN_SESSION_TOKENS = 1e3;
async function collect({ home = (0, import_node_os3.homedir)(), tz = "UTC", cacheFile = defaultCache(home), quota = readQuota } = {}) {
  const orca = await readOrca(home);
  for (const r of orca.records) r.provider = ALIAS[r.provider] || r.provider;
  const cache = loadCache(cacheFile);
  const providers = {};
  const units = [];
  const used = new Set(orca.records.map((r) => r.provider));
  const unread = unreadTools(home, READERS);
  for (const id of /* @__PURE__ */ new Set([...used, ...Object.keys(READERS), ...Object.keys(unread)])) {
    const reader = READERS[id];
    if (!reader) {
      providers[id] = { status: "no-reader", orcaSessions: count(orca.records, id), last: unread[id] || null };
      continue;
    }
    const roots = rootsFor(reader, home, orca);
    const found = [...new Set(roots.flatMap((r) => reader.files(r)))];
    const files = reader.choose ? reader.choose(found) : found;
    if (!files.length && !used.has(id)) continue;
    providers[id] = { status: files.length ? "ok" : "no-data", roots, files: files.length, orcaSessions: count(orca.records, id) };
    const read = [];
    for (const f of files) read.push(await readFile(reader, f, cache));
    units.push(...read);
    providers[id].lost = lostOf(read);
  }
  saveCache(cacheFile, cache, units);
  return { ...summarize({ orca, providers, units: bySession(units), tz }), quota: await quota() };
}
function bySession(units) {
  const flat = units.flatMap(({ st, ...u }) => (Array.isArray(st) ? st : [st]).map((one) => ({ ...u, st: one === st ? st : { ...one } })));
  for (const r of Object.values(READERS)) if (r.settle) r.settle(flat.filter((u) => u.provider === r.id).map((u) => u.st));
  return flat;
}
function defaultCache(home) {
  return (0, import_node_path11.join)(home, ".cache", "orca-usage-panel", `collect-v${CACHE_VERSION}.json`);
}
function count(records, id) {
  return records.filter((r) => r.provider === id).length;
}
function rootsFor(reader, home, orca) {
  const fromOrca = orca.records.filter((r) => r.provider === reader.id && r.home).map((r) => r.home);
  return [...new Set([...reader.defaultHomes(home, orca.dirs), ...fromOrca].filter(Boolean))];
}
async function readFile(reader, path, cache) {
  const s = stat(path);
  const old = cache.files[path];
  const wal = reader.stamp ? reader.stamp(path) : void 0;
  if (old && s && old.size === s.size && old.mtime === s.mtime && old.wal === wal) return { provider: reader.id, path, ...old };
  try {
    if (reader.mode === "file") return { provider: reader.id, path, size: s.size, mtime: s.mtime, wal, st: await reader.read(path, s ? s.mtime : Date.now()) };
    if (path.endsWith(".zst")) return { provider: reader.id, path, size: s.size, mtime: s.mtime, st: await readPacked(reader, path) };
    const resume = old && s && s.size > old.size;
    const st = resume ? old.st : blank2();
    const { lines, offset } = (reader.readNew || readNewLines)(path, resume ? old.offset : 0, s ? s.size : 0);
    reader.parse(lines, st);
    return { provider: reader.id, path, size: s.size, mtime: s.mtime, offset, st };
  } catch (e) {
    if (!LOST.includes(e.code)) throw e;
    const last = reader.mode === "file" && old ? old : { st: blank2() };
    return { provider: reader.id, path, ...last, lost: e.code, keep: last === old };
  }
}
var LOST = ["no-zstd", "bad-zstd", "no-sqlite", "bad-db"];
var blank2 = () => ({ sid: null, proj: null, title: null, entries: [] });
async function readPacked(reader, path) {
  const st = blank2();
  await zstdLines(path, (lines) => reader.parse(lines, st));
  return st;
}
function lostOf(units) {
  const lost = units.filter((u) => u.lost);
  return lost.length ? { n: lost.length, why: lost[0].lost } : null;
}
function loadCache(file) {
  try {
    const c = JSON.parse((0, import_node_fs8.readFileSync)(file, "utf8"));
    if (c.v === CACHE_VERSION) return c;
  } catch {
  }
  return { v: CACHE_VERSION, files: {} };
}
function saveCache(file, cache, units) {
  const files = {};
  for (const u of units) if (!u.lost || u.keep) files[u.path] = { size: u.size, mtime: u.mtime, wal: u.wal, offset: u.offset, st: u.st };
  try {
    (0, import_node_fs8.mkdirSync)((0, import_node_path11.dirname)(file), { recursive: true });
    (0, import_node_fs8.writeFileSync)(file + ".tmp", JSON.stringify({ v: CACHE_VERSION, files }));
    (0, import_node_fs8.renameSync)(file + ".tmp", file);
  } catch {
  }
  cache.files = files;
}
function summarize({ orca, providers, units, tz }) {
  const bucket = bucketer(tz);
  const seen = /* @__PURE__ */ new Set();
  const cells = /* @__PURE__ */ new Map();
  const bySid = /* @__PURE__ */ new Map();
  const best = fullest(units);
  const rootOf = parents(units);
  for (const u of [...units].sort((a, b) => (a.st.at || 0) - (b.st.at || 0))) {
    const sid = rootOf(u.st.sid || (0, import_node_path11.basename)(u.path).replace(/\.\w+$/, ""));
    const s = session(bySid, u, sid);
    for (const e of u.st.entries) {
      if (e[0]) {
        if (seen.has(e[0])) continue;
        seen.add(e[0]);
      }
      if (!(e[1] > 0)) continue;
      const v = (e[0] ? best.get(e[0]) : e).slice(3, 8);
      const total = totalOf(v);
      if (!total) continue;
      const model = e[2] || "?";
      const [day, hour] = bucket(e[1]).split("|");
      const key = `${day}|${hour}|${u.provider}|${model}`;
      add(cells, key, v);
      add(s.byModel, `${day}|${model}`, v);
      const d = s.days[day] || (s.days[day] = [0, 0, 0, 0, 0]);
      for (let k = 0; k < 5; k++) d[k] += v[k];
      s.models[model] = (s.models[model] || 0) + total;
      s.total += total;
      s.last = Math.max(s.last, e[1]);
    }
  }
  const sessions = [...bySid.values()].filter((s) => s.total >= MIN_SESSION_TOKENS).map((s) => ({
    p: s.p,
    sid: s.sid,
    title: s.title,
    proj: s.proj,
    last: s.last,
    days: s.days,
    model: Object.keys(s.models).sort((a, b) => s.models[b] - s.models[a])[0]
  }));
  linkOrca(sessions, orca);
  return {
    v: 1,
    machine: { hostname: (0, import_node_os3.hostname)(), platform: process.platform },
    tz,
    generatedAt: Date.now(),
    orca: { dirs: orca.dirs, catalog: orca.catalog },
    providers,
    cells: [...cells].map(([k, v]) => {
      const [day, hour, p, m] = k.split("|");
      return [day, Number(hour), p, m, ...v];
    }),
    projects: projectsOf(bySid.values()),
    sessions,
    bots: orca.bots.map(({ id, name, agent, tasks }) => ({ id, name, agent, tasks }))
  };
}
function fullest(units) {
  const best = /* @__PURE__ */ new Map();
  for (const u of units) for (const e of u.st.entries) {
    const old = e[0] && best.get(e[0]);
    if (e[0] && (!old || e[4] > old[4])) best.set(e[0], e);
  }
  return best;
}
function parents(units) {
  const up = new Map(units.filter((u) => u.st.parent).map((u) => [u.st.sid, u.st.parent]));
  return (sid) => {
    for (const seen = /* @__PURE__ */ new Set(); up.has(sid) && !seen.has(sid); sid = up.get(sid)) seen.add(sid);
    return sid;
  };
}
function add(map, key, v) {
  const c = map.get(key) || [0, 0, 0, 0, 0];
  for (let k = 0; k < 5; k++) c[k] += v[k];
  map.set(key, c);
}
function projectsOf(sessions) {
  const map = /* @__PURE__ */ new Map();
  for (const s of sessions) for (const [k, v] of s.byModel) add(map, JSON.stringify([k.slice(0, 10), s.p, s.proj, k.slice(11)]), v);
  return [...map].map(([k, v]) => [...JSON.parse(k), ...v]);
}
function session(map, u, sid) {
  const key = `${u.provider}|${sid}`;
  let s = map.get(key);
  if (!s) map.set(key, s = { p: u.provider, sid, title: null, proj: null, days: {}, models: {}, byModel: /* @__PURE__ */ new Map(), total: 0, last: 0 });
  const main2 = u.st.main ?? (0, import_node_path11.basename)(u.path).startsWith(sid);
  if (u.st.title && (main2 || !s.title)) s.title = u.st.title;
  if (u.st.proj && (main2 || !s.proj)) s.proj = (0, import_node_path11.basename)(u.st.proj);
  return s;
}
function linkOrca(sessions, orca) {
  const byNative = /* @__PURE__ */ new Map();
  for (const r of orca.records) for (const n of r.natives) byNative.set(n, r);
  const botOf = /* @__PURE__ */ new Map();
  for (const b of orca.bots) for (const s of b.orcaSessions) botOf.set(s, b.id);
  for (const s of sessions) {
    const r = byNative.get(s.sid);
    if (!r) continue;
    s.name = r.name || null;
    s.orcaModel = r.model || null;
    if (botOf.has(r.orcaId)) s.bot = botOf.get(r.orcaId);
  }
}
function bucketer(tz) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const memo = /* @__PURE__ */ new Map();
  return (ms) => {
    const h = Math.floor(ms / 9e5);
    let v = memo.get(h);
    if (!v) {
      const p = Object.fromEntries(fmt.formatToParts(new Date(h * 9e5)).map((x) => [x.type, x.value]));
      v = `${p.year}-${p.month}-${p.day}|${Number(p.hour)}`;
      memo.set(h, v);
    }
    return v;
  };
}

// src/collect/cli.mjs
var LINE = 76;
var PAGE_LINES = 900;
var TAG = ["@@", "OUP"].join("");
var dir = (0, import_node_path12.join)((0, import_node_os4.homedir)(), ".cache", "orca-usage-panel");
var outFile = (nonce) => (0, import_node_path12.join)(dir, `out-${nonce.replace(/[^\w-]/g, "")}.txt`);
function page(nonce, k) {
  const lines = (0, import_node_fs9.readFileSync)(outFile(nonce), "utf8").split("\n");
  const n = Math.max(1, Math.ceil(lines.length / PAGE_LINES));
  process.stdout.write(`
${TAG} ${nonce} BEGIN ${k} ${n}
`);
  process.stdout.write(lines.slice(k * PAGE_LINES, (k + 1) * PAGE_LINES).join("\n"));
  process.stdout.write(`
${TAG} ${nonce} END ${k}
`);
  if (k >= n - 1) (0, import_node_fs9.rmSync)(outFile(nonce), { force: true });
}
async function main([cmd, nonce, arg]) {
  try {
    if (cmd === "page") return page(nonce, Number(arg) || 0);
    const summary = await collect({ tz: arg || "UTC" });
    const b64 = (0, import_node_zlib.gzipSync)(JSON.stringify(summary)).toString("base64");
    (0, import_node_fs9.mkdirSync)(dir, { recursive: true });
    (0, import_node_fs9.writeFileSync)(outFile(nonce), b64.match(new RegExp(`.{1,${LINE}}`, "g")).join("\n"));
    page(nonce, 0);
  } catch (error) {
    process.stdout.write(`
${TAG} ${nonce} ERROR ${String(error && error.message || error).replace(/\s+/g, " ").slice(0, 300)}
`);
  }
}
main(process.argv.slice(2));
