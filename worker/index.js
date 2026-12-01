// CheongA 팀 사이트 Worker
// - 정적 파일(HTML/CSS/JS)은 Cloudflare 가 바로 내보낸다 (Worker 를 거치지 않음, 요청 무제한).
// - wrangler.jsonc 의 run_worker_first 경로만 여기로 온다.
import { Hono } from "hono";
import pub from "./public.js";
import api from "./admin-api.js";
import { currentUser } from "./auth.js";
import { BadInput } from "./validate.js";
import { syncRanking } from "./ctftime.js";

const app = new Hono();

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; font-src 'self'; " +
    "frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

// Worker 가 만든 응답에도 정적 파일과 같은 보안 헤더를 붙인다 (이미 있으면 그대로 둔다).
app.use("*", async (c, next) => {
  await next();
  const res = new Response(c.res.body, c.res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!res.headers.has(k)) res.headers.set(k, v);
  if (new URL(c.req.url).pathname.startsWith("/api/")) res.headers.set("cache-control", "no-store");
  c.res = res;
});

app.onError((err, c) => {
  if (err instanceof BadInput) return c.json({ error: err.message }, 400);
  if (err instanceof SyntaxError) return c.json({ error: "JSON 형식이 잘못되었습니다" }, 400);
  console.error(err);
  return c.json({ error: "서버 오류" }, 500);
});

app.route("/api/admin", api);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// 관리자 화면: Access 뒤에 있지만, 여기서도 토큰과 팀원 명단을 다시 확인한다.
app.get("/admin", (c) => c.redirect("/admin/", 301));
app.on(["GET", "HEAD"], "/admin/*", async (c) => {
  const user = await currentUser(c);
  if (!user) {
    const msg = c.get("email") ? "팀원 명단에 없는 계정입니다. 관리자에게 등록을 요청하세요." : "로그인이 필요합니다.";
    return c.text(msg, c.get("email") ? 403 : 401);
  }
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "no-store");
  return out;
});
app.all("/admin/*", (c) => c.text("Method not allowed", 405));

app.route("/", pub);

// 그 밖의 경로는 정적 파일
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      syncRanking(env)
        .then((r) => console.log("CTFtime 순위 갱신", r))
        .catch((e) => console.error("CTFtime 순위 갱신 실패", e))
    );
  },
};
