// workerd(wrangler dev)를 실행할 수 없는 PC 용: D1·R2·정적 파일 바인딩을 Node 로 흉내 낸다.
// 로컬 개발·테스트 전용이다. 실제 배포에는 쓰이지 않는다.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { join, extname, normalize, sep, dirname } from "node:path";

/* ---------- D1 ---------- */
class Stmt {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    return new Stmt(this.db, this.sql, args.map((a) => (typeof a === "boolean" ? Number(a) : a)));
  }
  async first(col) {
    const row = this.db.prepare(this.sql).get(...this.args);
    if (!row) return null;
    const plain = { ...row };
    return col ? plain[col] : plain;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })), success: true };
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
  }
}

export function makeD1(file, root) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  const has = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='posts'").get();
  if (!has) {
    for (const f of readdirSync(join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(join(root, "migrations", f), "utf8"));
    }
  }
  return {
    raw: db,
    prepare: (sql) => new Stmt(db, sql),
    exec: async (sql) => db.exec(sql),
  };
}

/* ---------- R2 ---------- */
export function makeR2(dir) {
  mkdirSync(dir, { recursive: true });
  const path = (key) => join(dir, key.replace(/\//g, "__"));
  return {
    async put(key, data, opts = {}) {
      const buf = data instanceof ReadableStream ? await new Response(data).arrayBuffer() : data;
      writeFileSync(path(key), Buffer.from(buf));
      writeFileSync(path(key) + ".meta", JSON.stringify(opts.httpMetadata || {}));
    },
    async head(key) {
      if (!existsSync(path(key))) return null;
      return { size: readFileSync(path(key)).length };
    },
    // R2 처럼 { range: Headers } 를 받으면 Range 헤더 구간만 돌려주고, 범위를 벗어나면 예외를 던진다.
    async get(key, opts = {}) {
      if (!existsSync(path(key))) return null;
      const all = readFileSync(path(key));
      const meta = { httpMetadata: JSON.parse(readFileSync(path(key) + ".meta", "utf8")), httpEtag: `"${all.length}"`, size: all.length };
      const m = opts.range && /^bytes=(\d*)-(\d*)$/.exec(opts.range.get("range") || "");
      if (!m || (m[1] === "" && m[2] === "")) return { ...meta, body: all };
      let start, end;
      if (m[1] === "") { start = Math.max(0, all.length - Number(m[2])); end = all.length - 1; }
      else { start = Number(m[1]); end = m[2] === "" ? all.length - 1 : Math.min(Number(m[2]), all.length - 1); }
      if (start >= all.length || start > end) throw new Error("range not satisfiable");
      return { ...meta, body: all.subarray(start, end + 1), range: { offset: start, length: end - start + 1 } };
    },
  };
}

/* ---------- 정적 파일 (ASSETS) ---------- */
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".png": "image/png",
  ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon",
};
const BLOCKED = /^(\.|node_modules|worker|migrations|scripts|seed|test|tools|package|wrangler)/;

export function makeAssets(root, headers = {}) {
  return {
    async fetch(req) {
      let p = decodeURIComponent(new URL(req.url).pathname);
      if (p.endsWith("/")) p += "index.html";
      const rel = normalize(p).replace(/^[\\/]+/, "");
      const file = join(root, rel);
      const bad = rel.split(sep).some((s) => s === "..") || BLOCKED.test(rel) || (rel.endsWith(".md") && !/^(posts|news)[\\/]/.test(rel));
      if (bad || !existsSync(file) || !statSync(file).isFile()) return new Response("Not found", { status: 404 });
      return new Response(req.method === "HEAD" ? null : readFileSync(file), {
        headers: { "content-type": TYPES[extname(file)] || "application/octet-stream", ...headers },
      });
    },
  };
}

/** wrangler.jsonc 의 run_worker_first 와 같은 규칙 */
export const runWorkerFirst = (path) =>
  /^\/(api\/|admin$|admin\/|uploads\/|posts\/|news\/)/.test(path) || path === "/data.json" || path === "/ranking.json";

export function loadDevVars(root) {
  const env = {};
  const f = join(root, ".dev.vars");
  if (!existsSync(f)) return env;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}
