// npm test  → Worker 의 권한·검증·공개 데이터 동작을 Node 에서 확인한다 (workerd 없이).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";
import worker from "../worker/index.js";
import { verifyAccessToken } from "../worker/auth.js";
import { toRanking } from "../worker/ctftime.js";
import { makeD1, makeR2, makeAssets } from "../scripts/node-shims.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ctx = { waitUntil() {}, passThroughOnException() {} };

function setup() {
  const DB = makeD1(":memory:", ROOT);
  DB.raw.exec(`INSERT INTO kv (key, value) VALUES ('site', '${JSON.stringify(JSON.parse(readFileSync(join(ROOT, "data.json"), "utf8"))).replace(/'/g, "''")}');`);
  DB.raw.exec("INSERT INTO users (email, role) VALUES ('a@team.test', 'member'), ('b@team.test', 'member');");
  const base = {
    ENVIRONMENT: "development",
    BOOTSTRAP_ADMINS: "boss@team.test",
    DB,
    UPLOADS: makeR2(mkdtempSync(join(tmpdir(), "r2-"))),
    ASSETS: makeAssets(ROOT),
  };
  const as = (email) => ({ ...base, DEV_USER_EMAIL: email });
  return { base, as };
}

const H = { "x-requested-with": "cheonga-admin", "content-type": "application/json" };
async function req(env, method, path, body, { headers = H, host = "http://localhost" } = {}) {
  const res = await worker.fetch(new Request(host + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, ctx);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

const post = (over = {}) => ({ kind: "blog", slug: "hello", title: "Hello", date: "2026-11-21", tags: ["Web"], body: "# hi", draft: false, ...over });

test("로그인 안 하면 관리자 API·화면 모두 401", async () => {
  const { base } = setup();
  assert.equal((await req(base, "GET", "/api/admin/me")).status, 401);
  assert.equal((await req(base, "GET", "/admin/")).status, 401);
});

test("개발용 우회 로그인은 localhost 에서만 동작", async () => {
  const { as } = setup();
  assert.equal((await req(as("boss@team.test"), "GET", "/api/admin/me")).status, 200);
  assert.equal((await req(as("boss@team.test"), "GET", "/api/admin/me", undefined, { host: "https://cheonga.example" })).status, 401);
});

test("팀원 명단에 없는 계정은 403", async () => {
  const { as } = setup();
  assert.equal((await req(as("stranger@evil.test"), "GET", "/api/admin/me")).status, 403);
  assert.equal((await req(as("stranger@evil.test"), "GET", "/admin/")).status, 403);
});

test("CSRF: 전용 헤더가 없거나 다른 Origin 이면 거부", async () => {
  const { as } = setup();
  const env = as("a@team.test");
  assert.equal((await req(env, "POST", "/api/admin/posts", post(), { headers: { "content-type": "application/json" } })).status, 403);
  assert.equal((await req(env, "POST", "/api/admin/posts", post(), { headers: { ...H, origin: "https://evil.test" } })).status, 403);
  assert.equal((await req(env, "POST", "/api/admin/posts", post(), { headers: { ...H, origin: "http://localhost" } })).status, 201);
});

test("팀원은 자기 글만 수정·삭제, 관리자는 모두 가능 (IDOR)", async () => {
  const { as } = setup();
  const { json } = await req(as("a@team.test"), "POST", "/api/admin/posts", post());
  const id = json.id;
  assert.equal((await req(as("b@team.test"), "PUT", `/api/admin/posts/${id}`, post({ title: "hacked" }))).status, 403);
  assert.equal((await req(as("b@team.test"), "DELETE", `/api/admin/posts/${id}`)).status, 403);
  const r = await req(as("b@team.test"), "GET", `/api/admin/posts/${id}`);
  assert.equal(r.json.editable, false);
  assert.equal((await req(as("a@team.test"), "PUT", `/api/admin/posts/${id}`, post({ title: "mine" }))).status, 200);
  assert.equal((await req(as("boss@team.test"), "PUT", `/api/admin/posts/${id}`, post({ title: "admin" }))).status, 200);
  assert.equal((await req(as("boss@team.test"), "DELETE", `/api/admin/posts/${id}`)).status, 200);
});

test("팀원은 사이트 정보·팀원 명단·기록을 바꾸거나 볼 수 없다", async () => {
  const { as } = setup();
  const env = as("a@team.test");
  const site = (await req(env, "GET", "/api/admin/site")).json.site;
  assert.equal((await req(env, "PUT", "/api/admin/site", site)).status, 403);
  assert.equal((await req(env, "GET", "/api/admin/users")).status, 403);
  assert.equal((await req(env, "POST", "/api/admin/users", { email: "x@y.z", role: "admin" })).status, 403);
  assert.equal((await req(env, "GET", "/api/admin/audit")).status, 403);
});

test("입력 검증: 잘못된 slug, javascript: 주소 거부", async () => {
  const { as } = setup();
  const env = as("a@team.test");
  for (const slug of ["../etc", "a/b", "index", "x.md", ""]) {
    assert.equal((await req(env, "POST", "/api/admin/posts", post({ slug }))).status, 400, slug);
  }
  assert.equal((await req(env, "POST", "/api/admin/posts", post({ kind: "news", url: "javascript:alert(1)" }))).status, 400);
  const admin = as("boss@team.test");
  const site = (await req(admin, "GET", "/api/admin/site")).json.site;
  site.members[0].links = { x: "javascript:alert(1)" };
  assert.equal((await req(admin, "PUT", "/api/admin/site", site)).status, 400);
  site.members[0].links = {};
  site.members[0].photo = "//evil.test/a.png";
  assert.equal((await req(admin, "PUT", "/api/admin/site", site)).status, 400);
});

test("연혁 순위(place): 1·2·3 만 저장, 공개 data.json 에 그대로 나간다", async () => {
  const { as, base } = setup();
  const admin = as("boss@team.test");
  const site = (await req(admin, "GET", "/api/admin/site")).json.site;
  site.history.push({ date: "2026.11", title: "Medal CTF", desc: "", place: "4" });
  assert.equal((await req(admin, "PUT", "/api/admin/site", site)).status, 400);
  site.history.at(-1).place = "2";
  site.history.push({ date: "2026.11", title: "No medal", desc: "", place: "" });
  assert.equal((await req(admin, "PUT", "/api/admin/site", site)).status, 200);
  const pub = (await req(base, "GET", "/data.json")).json.history;
  assert.equal(pub.find((h) => h.title === "Medal CTF").place, 2);
  assert.equal("place" in pub.find((h) => h.title === "No medal"), false);
});

test("같은 slug 중복 거부", async () => {
  const { as } = setup();
  const env = as("a@team.test");
  assert.equal((await req(env, "POST", "/api/admin/posts", post())).status, 201);
  assert.equal((await req(env, "POST", "/api/admin/posts", post())).status, 400);
});

test("임시 글은 공개 목록·본문에 나오지 않는다", async () => {
  const { as, base } = setup();
  await req(as("a@team.test"), "POST", "/api/admin/posts", post({ slug: "secret", draft: true }));
  await req(as("a@team.test"), "POST", "/api/admin/posts", post({ slug: "open" }));
  const list = (await req(base, "GET", "/posts/index.json")).json;
  assert.deepEqual(list.map((p) => p.slug), ["open"]);
  assert.equal((await req(base, "GET", "/posts/secret.md")).status, 404);
  const md = await req(base, "GET", "/posts/open.md");
  assert.match(md.text, /^---\ntitle: Hello\n/);
});

test("마지막 관리자는 강등·삭제할 수 없다", async () => {
  const { as } = setup();
  const admin = as("boss@team.test");
  assert.equal((await req(admin, "POST", "/api/admin/users", { email: "Boss@team.test", role: "admin" })).status, 201);
  assert.equal((await req(admin, "PUT", "/api/admin/users/boss%40team.test", { role: "member" })).status, 400);
  assert.equal((await req(admin, "DELETE", "/api/admin/users/boss%40team.test")).status, 400);
  assert.equal((await req(admin, "DELETE", "/api/admin/users/a%40team.test")).status, 200);
  const log = (await req(admin, "GET", "/api/admin/audit")).json;
  assert.deepEqual(log.map((l) => l.action), ["user.remove", "user.add"]);
});

test("업로드: 이미지가 아니면 거부, 이미지는 안전한 헤더로 제공", async () => {
  const { as, base } = setup();
  const env = as("a@team.test");
  const up = (body, type) =>
    worker.fetch(new Request("http://localhost/api/admin/uploads", {
      method: "POST", headers: { "x-requested-with": "cheonga-admin", "content-type": type, "content-length": String(Buffer.byteLength(body)) }, body,
    }), env, ctx);
  assert.equal((await up("<svg onload=alert(1)>", "image/png")).status, 400);
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const res = await up(png, "image/png");
  assert.equal(res.status, 201);
  const { url } = await res.json();
  assert.match(url, /^\/uploads\/\d{4}\/[a-f0-9]{32}\.png$/);
  const got = await req(base, "GET", url);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.match(got.headers.get("content-security-policy"), /sandbox/);
  assert.equal((await req(base, "GET", "/uploads/../../etc/passwd")).status, 404);
});

test("동영상 업로드: MP4·WebM 허용, 이미지 브랜드·초과 크기 거부, 구간(Range) 재생 지원", async () => {
  const { as, base } = setup();
  const env = as("a@team.test");
  const up = (body, headers = {}) =>
    worker.fetch(new Request("http://localhost/api/admin/uploads", {
      method: "POST", headers: { "x-requested-with": "cheonga-admin", "content-type": "video/mp4", "content-length": String(body.length), ...headers }, body,
    }), env, ctx);
  const mp4 = Buffer.concat([Buffer.from("000000206674797069736f6d", "hex"), Buffer.alloc(1000, 7)]); // ....ftypisom
  const res = await up(mp4);
  assert.equal(res.status, 201);
  const { url, type } = await res.json();
  assert.match(url, /^\/uploads\/\d{4}\/[a-f0-9]{32}\.mp4$/);
  assert.equal(type, "video/mp4");

  const full = await worker.fetch(new Request("http://localhost" + url), base, ctx);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), "video/mp4");
  assert.equal(full.headers.get("accept-ranges"), "bytes");
  assert.equal((await full.arrayBuffer()).byteLength, mp4.length);

  const part = await worker.fetch(new Request("http://localhost" + url, { headers: { range: "bytes=100-199" } }), base, ctx);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 100-199/${mp4.length}`);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  const tail = await worker.fetch(new Request("http://localhost" + url, { headers: { range: "bytes=-10" } }), base, ctx);
  assert.equal(tail.headers.get("content-range"), `bytes ${mp4.length - 10}-${mp4.length - 1}/${mp4.length}`);
  const bad = await worker.fetch(new Request("http://localhost" + url, { headers: { range: "bytes=99999-" } }), base, ctx);
  assert.equal(bad.status, 416);

  const webm = Buffer.concat([Buffer.from("1a45dfa3", "hex"), Buffer.alloc(100)]);
  assert.match((await (await up(webm)).json()).url, /\.webm$/);
  const heic = Buffer.concat([Buffer.from("000000186674797068656963", "hex"), Buffer.alloc(100)]); // ....ftypheic
  assert.equal((await up(heic)).status, 400);
  // 이미지인데 5MB 를 넘는다고 알려 오면 거부
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(100)]);
  assert.equal((await up(png, { "content-length": String(6 * 1024 * 1024) })).status, 400);
  // 90MB 초과 동영상은 본문을 읽기 전에 거부
  assert.equal((await up(mp4, { "content-length": String(91 * 1024 * 1024) })).status, 400);
});

test("마크다운: .mp4/.webm 은 동영상, 그 외는 이미지로 표시", () => {
  const src = readFileSync(join(ROOT, "posts.js"), "utf8");
  const md = new Function("document", src + "\nreturn md;")({ querySelector: () => null, body: { dataset: {} } });
  assert.match(md("![데모](/uploads/2026/" + "a".repeat(32) + ".mp4)"), /<video src="\/uploads\/2026\/a{32}\.mp4" controls/);
  assert.match(md("![그림](/uploads/2026/" + "a".repeat(32) + ".webp)"), /<img src=/);
  assert.doesNotMatch(md("![x](javascript:alert(1).mp4)"), /<video|<img/);
});

test("마크다운: 유튜브 주소는 글 안 재생기(youtube-nocookie)로 표시", () => {
  const src = readFileSync(join(ROOT, "posts.js"), "utf8");
  const md = new Function("document", src + "\nreturn md;")({ querySelector: () => null, body: { dataset: {} } });
  const embed = (u) => (/<iframe src="([^"]+)"/.exec(md(`![데모](${u})`)) || [])[1];
  const base = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0";
  assert.equal(embed("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), base);
  assert.equal(embed("https://youtu.be/dQw4w9WgXcQ?si=abc&t=90"), base + "&amp;start=90");
  assert.equal(embed("https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s"), base + "&amp;start=90");
  assert.equal(embed("https://youtube.com/shorts/dQw4w9WgXcQ"), base);
  assert.match(md("![s](https://youtube.com/shorts/dQw4w9WgXcQ)"), /class="yt shorts"/);
  // 영상 ID 가 아니거나 다른 사이트면 재생기를 만들지 않는다
  assert.equal(embed("https://www.youtube.com/watch?v=x%22onload%3D"), undefined);
  assert.equal(embed("https://evil.test/watch?v=dQw4w9WgXcQ"), undefined);
  assert.equal(embed("https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ"), undefined);
  // 일반 링크 [글](유튜브) 는 링크 그대로
  assert.match(md("[보기](https://youtu.be/dQw4w9WgXcQ)"), /<a href="https:\/\/youtu.be\/dQw4w9WgXcQ"/);
});

test("정적 파일: 소스 코드·설정은 노출되지 않는다", async () => {
  const { base } = setup();
  for (const p of ["/package.json", "/wrangler.jsonc", "/worker/index.js", "/.dev.vars", "/migrations/0001_init.sql"]) {
    assert.equal((await req(base, "GET", p)).status, 404, p);
  }
  const r = await req(base, "GET", "/data.json");
  assert.equal(r.json.name, "CheongA");
  assert.ok(r.headers.get("content-security-policy"));
});

test("Access 토큰 검증: 서명·aud·만료를 확인", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const env = { ACCESS_TEAM_DOMAIN: "cheonga.cloudflareaccess.com", ACCESS_AUD: "aud123" };
  const sign = (claims, exp = "5m") =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer("https://cheonga.cloudflareaccess.com")
      .setIssuedAt().setExpirationTime(exp).sign(privateKey);
  assert.equal(await verifyAccessToken(await sign({ email: "A@Team.test", aud: "aud123" }), env, jwks), "a@team.test");
  assert.equal(await verifyAccessToken(await sign({ email: "a@team.test", aud: "other" }), env, jwks), null);
  assert.equal(await verifyAccessToken(await sign({ email: "a@team.test", aud: "aud123" }, Math.floor(Date.now() / 1000) - 10), env, jwks), null);
  const { privateKey: evil } = await generateKeyPair("RS256");
  const forged = await new SignJWT({ email: "a@team.test", aud: "aud123" }).setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer("https://cheonga.cloudflareaccess.com").setExpirationTime("5m").sign(evil);
  assert.equal(await verifyAccessToken(forged, env, jwks), null);
  assert.equal(await verifyAccessToken("x.y.z", env, jwks), null);
  assert.equal(await verifyAccessToken(await sign({ email: "a@team.test", aud: "aud123" }), { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" }, jwks), null);
});

test("CTFtime 응답 → ranking.json 형식", () => {
  const team = { country: "KR", rating: [{ 2025: { rating_place: 300, country_place: 20, rating_points: 10 } }, { 2026: { rating_place: 196, country_place: 14, rating_points: 295.72 } }] };
  assert.deepEqual(toRanking(team, "414320", new Date("2026-11-21T00:00:00Z")), {
    year: 2026, global: 196, country: 14, countryName: "KR", points: "295.720", url: "https://ctftime.org/team/414320", updated: "2026-11-21",
  });
  assert.equal(toRanking(team, "1", new Date("2027-01-02T00:00:00Z")).year, 2026);
});
