// 기존 정적 사이트의 내용(data.json, ranking.json, posts/*.md, news/*.md)을
// D1 에 넣을 SQL 파일(seed/seed.sql)로 만든다.
//   npm run db:seed:local   → 로컬 DB 에 넣기
//   npm run db:seed:remote  → 실제 DB 에 넣기
// 같은 slug 의 글은 덮어쓴다(INSERT OR REPLACE). 웹에서 고친 글이 있다면 다시 실행하지 않는다.
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const q = (v) => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);

function parseFM(text) {
  text = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(text);
  const meta = {};
  if (!m) return { meta, body: text.trim() };
  for (const line of m[1].split("\n")) {
    const k = line.indexOf(":");
    if (k > 0 && !line.trimStart().startsWith("#")) {
      meta[line.slice(0, k).trim().toLowerCase()] = line.slice(k + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body: m[2].trim() };
}
const tagList = (v) => (v ? v.split(/[,，]/).map((t) => t.trim()).filter(Boolean) : []);

const out = ["-- 자동 생성 파일 (scripts/build-seed.mjs). 직접 고치지 않는다."];

const site = JSON.parse(readFileSync(join(ROOT, "data.json"), "utf8"));
out.push(`INSERT OR REPLACE INTO kv (key, value, updated_by) VALUES ('site', ${q(JSON.stringify(site))}, 'seed');`);

if (existsSync(join(ROOT, "ranking.json"))) {
  const ranking = JSON.parse(readFileSync(join(ROOT, "ranking.json"), "utf8"));
  out.push(`INSERT OR REPLACE INTO kv (key, value, updated_by) VALUES ('ranking', ${q(JSON.stringify(ranking))}, 'seed');`);
}

let count = 0;
for (const [dir, kind] of [["posts", "blog"], ["news", "news"]]) {
  const path = join(ROOT, dir);
  if (!existsSync(path)) continue;
  for (const file of readdirSync(path).filter((f) => f.endsWith(".md")).sort()) {
    const slug = basename(file, ".md");
    if (!/^[\w.-]+$/.test(slug)) {
      console.warn(`건너뜀 (slug 형식 아님): ${dir}/${file}`);
      continue;
    }
    const { meta, body } = parseFM(readFileSync(join(path, file), "utf8"));
    const draft = /^(true|yes|1)$/i.test(meta.draft || "") ? 1 : 0;
    out.push(
      "INSERT OR REPLACE INTO posts (kind, slug, title, date, tags, author, source, url, summary, body, draft) VALUES (" +
        [kind, slug, meta.title || slug, meta.date || "", JSON.stringify(tagList(meta.tags)), meta.author || "",
         meta.source || "", meta.url || "", meta.summary || "", body].map(q).join(", ") +
        `, ${draft});`
    );
    count++;
  }
}

mkdirSync(join(ROOT, "seed"), { recursive: true });
writeFileSync(join(ROOT, "seed", "seed.sql"), out.join("\n") + "\n", "utf8");
console.log(`seed/seed.sql: 사이트 설정 + 글 ${count}개`);
