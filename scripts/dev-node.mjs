// wrangler dev 대신 쓰는 로컬 서버 (workerd 실행이 막힌 PC 용).
//   npm run dev:node   → http://localhost:8787
// DB 는 .wrangler/node-dev.sqlite, 업로드는 .wrangler/node-r2/ 에 저장된다. 처음 실행하면 기존 내용을 시드한다.
//   http://localhost:8787/__scheduled  → CTFtime 순위 갱신(예약 작업)을 한 번 실행
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import worker from "../worker/index.js";
import { makeD1, makeR2, makeAssets, runWorkerFirst, loadDevVars } from "./node-shims.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 8787);

const wrangler = JSON.parse(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const SECURITY = {};
for (const line of readFileSync(join(ROOT, "_headers"), "utf8").split(/\r?\n/).slice(1)) {
  const i = line.indexOf(":");
  if (i > 0) SECURITY[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
}

const DB = makeD1(join(ROOT, ".wrangler", "node-dev.sqlite"), ROOT);
if (!(await DB.prepare("SELECT key FROM kv WHERE key = 'site'").first())) {
  execFileSync(process.execPath, [join(ROOT, "scripts", "build-seed.mjs")], { stdio: "inherit" });
  DB.raw.exec(readFileSync(join(ROOT, "seed", "seed.sql"), "utf8"));
  console.log("로컬 DB 시드 완료");
}

const env = {
  ...wrangler.vars,
  ...loadDevVars(ROOT),
  DB,
  UPLOADS: makeR2(join(ROOT, ".wrangler", "node-r2")),
  ASSETS: makeAssets(ROOT, SECURITY),
};
if (!existsSync(join(ROOT, ".dev.vars"))) console.warn(".dev.vars 가 없어 관리자 화면에 로그인할 수 없습니다 (.dev.vars.example 참고)");

const ctx = { waitUntil: (p) => p.catch?.(console.error), passThroughOnException() {} };

createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || `localhost:${PORT}`}${req.url}`;
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = chunks.length && !["GET", "HEAD"].includes(req.method) ? Buffer.concat(chunks) : undefined;
    const request = new Request(url, { method: req.method, headers: req.headers, body });
    const path = new URL(url).pathname;

    let response;
    if (path === "/__scheduled") {
      let job;
      await worker.scheduled({ cron: "manual" }, env, { waitUntil: (p) => (job = p) });
      await job;
      response = new Response("scheduled 실행됨 (콘솔 로그 확인)\n");
    } else if (runWorkerFirst(path)) {
      response = await worker.fetch(request, env, ctx);
    } else {
      response = await env.ASSETS.fetch(request);
      if (response.status === 404) response = await worker.fetch(request, env, ctx);
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch (e) {
    console.error(e);
    res.writeHead(500).end("dev server error");
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}  (관리자: http://localhost:${PORT}/admin/)`));
