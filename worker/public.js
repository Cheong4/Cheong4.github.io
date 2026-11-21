// 방문자용: 기존 정적 파일과 같은 주소·형식으로 DB 내용을 내보낸다.
// (data.json, ranking.json, posts/index.json, posts/<slug>.md, news/index.json, news/<slug>.md)
// 그래서 기존 화면 코드(app.js, posts.js)를 바꾸지 않아도 된다.
// DB 에 아직 내용이 없으면(시드 전) 저장소의 정적 파일을 그대로 보여 준다.
import { Hono } from "hono";
import { SLUG_RE } from "./validate.js";

const pub = new Hono();

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-cache" };

async function kvGet(env, key) {
  const row = await env.DB.prepare("SELECT value FROM kv WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

// 시드 전이면 정적 파일로 넘긴다
const isSeeded = async (env) => (await kvGet(env, "site")) !== null;
const asset = (c) => c.env.ASSETS.fetch(c.req.raw);

export function autoSummary(body) {
  return body.replace(/[#>*`[\]!|]/g, "").replace(/\s+/g, " ").trim().slice(0, 140);
}

export function listItem(row, includeBody) {
  const item = { slug: row.slug, title: row.title, date: row.date, tags: JSON.parse(row.tags || "[]") };
  if (row.author) item.author = row.author;
  if (row.source) item.source = row.source;
  if (row.url) item.url = row.url;
  item.summary = row.summary || autoSummary(row.body || "");
  if (includeBody) item.body = row.body;
  return item;
}

export function toMarkdown(row) {
  const meta = [["title", row.title], ["date", row.date], ["author", row.author], ["source", row.source], ["url", row.url],
    ["tags", JSON.parse(row.tags || "[]").join(", ")], ["summary", row.summary]];
  const fm = meta.filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]+/g, " ")}`).join("\n");
  return `---\n${fm}\n---\n${row.body}\n`;
}

pub.get("/data.json", async (c) => {
  const v = await kvGet(c.env, "site");
  return v === null ? asset(c) : new Response(v, { headers: JSON_HEADERS });
});

pub.get("/ranking.json", async (c) => {
  const v = await kvGet(c.env, "ranking");
  return v === null ? asset(c) : new Response(v, { headers: JSON_HEADERS });
});

for (const [dir, kind] of [["posts", "blog"], ["news", "news"]]) {
  pub.get(`/${dir}/:file`, async (c) => {
    const file = c.req.param("file");
    const isIndex = file === "index.json";
    const slug = file.endsWith(".md") ? file.slice(0, -3) : null;
    if (!isIndex && (!slug || !SLUG_RE.test(slug))) return asset(c); // 그 밖의 파일(이미지 등)은 정적 파일
    if (!(await isSeeded(c.env))) return asset(c);

    if (isIndex) {
      const { results } = await c.env.DB.prepare(
        "SELECT slug, title, date, tags, author, source, url, summary, body FROM posts WHERE kind = ? AND draft = 0 ORDER BY date DESC, slug DESC"
      ).bind(kind).all();
      return new Response(JSON.stringify(results.map((r) => listItem(r, kind === "news"))), { headers: JSON_HEADERS });
    }
    const row = await c.env.DB.prepare("SELECT * FROM posts WHERE kind = ? AND slug = ? AND draft = 0").bind(kind, slug).first();
    if (!row) return c.text("Not found", 404);
    return new Response(toMarkdown(row), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-cache" } });
  });
}

// 업로드한 이미지 (R2)
const UPLOAD_KEY = /^\d{4}\/[a-f0-9]{32}\.(webp|png|jpg)$/;
pub.get("/uploads/*", async (c) => {
  const key = c.req.path.slice("/uploads/".length);
  if (!UPLOAD_KEY.test(key)) return c.text("Not found", 404);
  const obj = await c.env.UPLOADS.get(key);
  if (!obj) return c.text("Not found", 404);
  return new Response(obj.body, {
    headers: {
      "content-type": obj.httpMetadata?.contentType || "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
      "content-disposition": "inline",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      etag: obj.httpEtag,
    },
  });
});

export default pub;
