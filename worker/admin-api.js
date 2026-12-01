// 팀원 전용 API (/api/admin/*). 모든 요청에서 로그인(Access)과 역할을 확인한다.
import { Hono } from "hono";
import { currentUser } from "./auth.js";
import { BadInput, validatePost, validateSite, validateUser } from "./validate.js";
import { syncRanking } from "./ctftime.js";

const api = new Hono();

const MAX_UPLOAD = 5 * 1024 * 1024;

async function audit(c, action, target = "", detail = "") {
  await c.env.DB.prepare("INSERT INTO audit_log (email, action, target, detail) VALUES (?, ?, ?, ?)")
    .bind(c.get("user").email, action, String(target).slice(0, 200), String(detail).slice(0, 500))
    .run();
}

const isAdmin = (c) => c.get("user").role === "admin";
const forbidden = (c) => c.json({ error: "권한이 없습니다" }, 403);

// 1) 로그인·팀원 확인
api.use("*", async (c, next) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: c.get("email") ? "팀원 명단에 없는 계정입니다" : "로그인이 필요합니다" }, c.get("email") ? 403 : 401);
  await next();
});

// 2) CSRF: 값을 바꾸는 요청은 같은 사이트에서, 전용 헤더를 붙여서만 받는다.
//    (다른 사이트는 CORS 사전 요청 없이 이 헤더를 보낼 수 없고, 사전 요청은 허용하지 않는다)
api.use("*", async (c, next) => {
  if (!["GET", "HEAD"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (c.req.header("x-requested-with") !== "cheonga-admin" || (origin && origin !== new URL(c.req.url).origin)) {
      return c.json({ error: "잘못된 요청입니다" }, 403);
    }
  }
  await next();
});

api.onError((err, c) => {
  if (err instanceof BadInput) return c.json({ error: err.message }, 400);
  if (err instanceof SyntaxError) return c.json({ error: "JSON 형식이 잘못되었습니다" }, 400);
  console.error(err);
  return c.json({ error: "서버 오류" }, 500);
});

api.get("/me", (c) => c.json(c.get("user")));

/* ---------- 글 (블로그·뉴스) ---------- */
// 팀원: 글 작성, 자기 글 수정·삭제 / 관리자: 모든 글

api.get("/posts", async (c) => {
  const kind = c.req.query("kind");
  if (kind !== "blog" && kind !== "news") throw new BadInput("kind: blog 또는 news");
  const { results } = await c.env.DB.prepare(
    "SELECT id, kind, slug, title, date, draft, author, source, owner_email, updated_at FROM posts WHERE kind = ? ORDER BY date DESC, slug DESC"
  ).bind(kind).all();
  return c.json(results);
});

const loadPost = (c, id) => c.env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(Number(id) || 0).first();
const canEdit = (c, row) => isAdmin(c) || (row.owner_email && row.owner_email === c.get("user").email);

api.get("/posts/:id", async (c) => {
  const row = await loadPost(c, c.req.param("id"));
  if (!row) return c.json({ error: "글이 없습니다" }, 404);
  return c.json({ ...row, tags: JSON.parse(row.tags || "[]"), editable: canEdit(c, row) });
});

const slugTaken = async (c, kind, slug, exceptId = 0) =>
  !!(await c.env.DB.prepare("SELECT id FROM posts WHERE kind = ? AND slug = ? AND id != ?").bind(kind, slug, exceptId).first());

api.post("/posts", async (c) => {
  const p = validatePost(await c.req.json());
  if (await slugTaken(c, p.kind, p.slug)) throw new BadInput("같은 주소(slug)의 글이 이미 있습니다");
  const res = await c.env.DB.prepare(
    "INSERT INTO posts (kind, slug, title, date, tags, author, source, url, summary, body, draft, owner_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(p.kind, p.slug, p.title, p.date, JSON.stringify(p.tags), p.author, p.source, p.url, p.summary, p.body, p.draft, c.get("user").email).run();
  const id = res.meta.last_row_id;
  await audit(c, "post.create", `${p.kind}/${p.slug}`, p.title);
  return c.json({ id }, 201);
});

api.put("/posts/:id", async (c) => {
  const row = await loadPost(c, c.req.param("id"));
  if (!row) return c.json({ error: "글이 없습니다" }, 404);
  if (!canEdit(c, row)) return forbidden(c);
  const p = validatePost({ ...(await c.req.json()), kind: row.kind }); // 종류는 바꾸지 않는다
  if (await slugTaken(c, p.kind, p.slug, row.id)) throw new BadInput("같은 주소(slug)의 글이 이미 있습니다");
  await c.env.DB.prepare(
    "UPDATE posts SET slug = ?, title = ?, date = ?, tags = ?, author = ?, source = ?, url = ?, summary = ?, body = ?, draft = ?, " +
      "updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?"
  ).bind(p.slug, p.title, p.date, JSON.stringify(p.tags), p.author, p.source, p.url, p.summary, p.body, p.draft, row.id).run();
  await audit(c, "post.update", `${p.kind}/${p.slug}`, row.slug !== p.slug ? `slug ${row.slug} → ${p.slug}` : p.title);
  return c.json({ id: row.id });
});

api.delete("/posts/:id", async (c) => {
  const row = await loadPost(c, c.req.param("id"));
  if (!row) return c.json({ error: "글이 없습니다" }, 404);
  if (!canEdit(c, row)) return forbidden(c);
  await c.env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(row.id).run();
  await audit(c, "post.delete", `${row.kind}/${row.slug}`, row.title);
  return c.json({ ok: true });
});

/* ---------- 사이트 정보 (팀 소개·멤버·연혁) : 관리자 ---------- */

api.get("/site", async (c) => {
  const row = await c.env.DB.prepare("SELECT value, updated_at, updated_by FROM kv WHERE key = 'site'").first();
  return c.json({ site: row ? JSON.parse(row.value) : null, updated_at: row?.updated_at, updated_by: row?.updated_by });
});

api.put("/site", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const site = validateSite(await c.req.json());
  await c.env.DB.prepare(
    "INSERT INTO kv (key, value, updated_at, updated_by) VALUES ('site', ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'), ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by"
  ).bind(JSON.stringify(site), c.get("user").email).run();
  await audit(c, "site.update", "site", `멤버 ${site.members.length}명, 연혁 ${site.history.length}건`);
  return c.json({ ok: true });
});

api.post("/ranking/refresh", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const ranking = await syncRanking(c.env);
  await audit(c, "ranking.refresh", "ranking", `global #${ranking.global}`);
  return c.json(ranking);
});

/* ---------- 팀원 관리 : 관리자 ---------- */

api.get("/users", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const { results } = await c.env.DB.prepare("SELECT email, name, role, created_at FROM users ORDER BY role DESC, email").all();
  return c.json(results);
});

const adminCount = async (c) => (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first()).n;

api.post("/users", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const u = validateUser(await c.req.json());
  const exists = await c.env.DB.prepare("SELECT email FROM users WHERE email = ?").bind(u.email).first();
  if (exists) throw new BadInput("이미 등록된 이메일입니다");
  await c.env.DB.prepare("INSERT INTO users (email, name, role) VALUES (?, ?, ?)").bind(u.email, u.name, u.role).run();
  await audit(c, "user.add", u.email, u.role);
  return c.json({ ok: true }, 201);
});

api.put("/users/:email", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const email = decodeURIComponent(c.req.param("email")).toLowerCase();
  const u = validateUser(await c.req.json(), { requireEmail: false });
  const row = await c.env.DB.prepare("SELECT role FROM users WHERE email = ?").bind(email).first();
  if (!row) return c.json({ error: "등록되지 않은 팀원입니다" }, 404);
  if (row.role === "admin" && u.role !== "admin" && (await adminCount(c)) <= 1) throw new BadInput("마지막 관리자는 역할을 바꿀 수 없습니다");
  await c.env.DB.prepare("UPDATE users SET name = ?, role = ? WHERE email = ?").bind(u.name, u.role, email).run();
  await audit(c, "user.update", email, u.role);
  return c.json({ ok: true });
});

api.delete("/users/:email", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const email = decodeURIComponent(c.req.param("email")).toLowerCase();
  if (email === c.get("user").email) throw new BadInput("자기 자신은 삭제할 수 없습니다");
  const row = await c.env.DB.prepare("SELECT role FROM users WHERE email = ?").bind(email).first();
  if (!row) return c.json({ error: "등록되지 않은 팀원입니다" }, 404);
  if (row.role === "admin" && (await adminCount(c)) <= 1) throw new BadInput("마지막 관리자는 삭제할 수 없습니다");
  await c.env.DB.prepare("DELETE FROM users WHERE email = ?").bind(email).run();
  await audit(c, "user.remove", email);
  return c.json({ ok: true });
});

/* ---------- 이미지·동영상 업로드 ---------- */
// 이미지는 브라우저에서 다시 그려(재인코딩) EXIF 를 지운 뒤 올린다.
// 동영상(MP4·WebM)은 그대로 올리되, 메모리에 다 담지 않고 R2 로 흘려 보낸다 (Worker 메모리 128MB).
// 서버는 앞부분 바이트(파일 시그니처)로 형식을 다시 확인한다.

const MAX_VIDEO = 90 * 1024 * 1024; // Cloudflare 무료 플랜 요청 본문 한도(100MB) 안쪽

// 반환: [확장자, content-type, 최대 크기]
function sniffUpload(b) {
  const ascii = (s, e) => String.fromCharCode(...b.slice(s, e));
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return ["png", "image/png", MAX_UPLOAD];
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ["jpg", "image/jpeg", MAX_UPLOAD];
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return ["webp", "image/webp", MAX_UPLOAD];
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return ["webm", "video/webm", MAX_VIDEO];
  // MP4·MOV: 4번째 바이트부터 'ftyp'. HEIC·AVIF 같은 이미지 브랜드는 제외.
  if (ascii(4, 8) === "ftyp" && !/^(heic|heix|hevc|heim|heis|mif1|msf1|avif|avis)$/.test(ascii(8, 12))) return ["mp4", "video/mp4", MAX_VIDEO];
  return null;
}

const TOO_BIG = "파일이 너무 큽니다 (이미지 5MB, 동영상 90MB 이하)";

api.post("/uploads", async (c) => {
  const len = Number(c.req.header("content-length") || 0);
  if (!Number.isInteger(len) || len <= 0 || !c.req.raw.body) throw new BadInput("파일이 비어 있습니다");
  if (len > MAX_VIDEO) throw new BadInput(TOO_BIG);

  // 앞부분 16바이트 이상을 읽어 형식을 확인한다.
  const reader = c.req.raw.body.getReader();
  const head = [];
  let got = 0;
  while (got < 16) {
    const { done, value } = await reader.read();
    if (done) break;
    head.push(value);
    got += value.byteLength;
  }
  const first = new Uint8Array(got);
  head.reduce((at, part) => (first.set(part, at), at + part.byteLength), 0);
  const kind = sniffUpload(first);
  if (!kind) {
    await reader.cancel().catch(() => {});
    throw new BadInput("PNG, JPEG, WebP 이미지나 MP4, WebM 동영상만 올릴 수 있습니다");
  }
  if (len > kind[2]) {
    await reader.cancel().catch(() => {});
    throw new BadInput(TOO_BIG);
  }

  // 읽은 앞부분 + 나머지를 길이가 고정된 스트림으로 R2 에 넣는다.
  // FixedLengthStream 은 실제 길이가 content-length 와 다르면 실패하므로 한도를 넘겨 보낼 수 없다.
  const { readable, writable } = typeof FixedLengthStream === "function" ? new FixedLengthStream(len) : new TransformStream();
  const pump = (async () => {
    const w = writable.getWriter();
    try {
      await w.write(first);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await w.write(value);
      }
      await w.close();
    } catch (e) {
      await w.abort(e).catch(() => {});
      throw e;
    }
  })();

  const rand = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const key = `${new Date().getUTCFullYear()}/${rand}.${kind[0]}`;
  try {
    await Promise.all([c.env.UPLOADS.put(key, readable, { httpMetadata: { contentType: kind[1] } }), pump]);
  } catch {
    throw new BadInput("업로드가 중간에 끊겼거나 파일 크기가 맞지 않습니다. 다시 시도해 주세요");
  }
  await c.env.DB.prepare("INSERT INTO uploads (key, content_type, size, owner_email) VALUES (?, ?, ?, ?)")
    .bind(key, kind[1], len, c.get("user").email).run();
  await audit(c, "upload", key, `${len} bytes`);
  return c.json({ url: `/uploads/${key}`, type: kind[1] }, 201);
});

/* ---------- 작업 기록 : 관리자 ---------- */

api.get("/audit", async (c) => {
  if (!isAdmin(c)) return forbidden(c);
  const { results } = await c.env.DB.prepare("SELECT at, email, action, target, detail FROM audit_log ORDER BY id DESC LIMIT 200").all();
  return c.json(results);
});

export default api;
