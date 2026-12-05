/* blog.html / news.html / post.html 공용 스크립트 (data-page 값으로 동작 결정) */
const $ = (s) => document.querySelector(s);
const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- 아주 작은 마크다운 렌더러 (모든 입력은 이스케이프 후 변환) ---------- */
const isSafeUrl = (u) => {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(u.trim());
  return !m || /^(https?|mailto)$/i.test(m[1]);
};

/* 유튜브 주소 → 글 안에서 바로 재생되는 재생기.
   youtube.com/watch?v=ID, youtu.be/ID, youtube.com/shorts/ID, /embed/ID, /live/ID 와 시작 시각(t=90, t=1m30s)을 알아본다.
   영상 ID(11자)만 꺼내 주소를 새로 만들기 때문에 다른 값이 재생기 주소로 섞여 들어가지 않는다.
   label 없이 부르면 유튜브 주소인지 여부만 돌려준다. (u 는 이미 HTML 이스케이프된 문자열) */
function youtube(u, label) {
  let url;
  try {
    url = new URL(u.replace(/&amp;/g, "&"));
  } catch {
    return "";
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
  let id = "";
  let shorts = false;
  if (host === "youtu.be") id = url.pathname.slice(1);
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const m = /^\/(shorts|embed|live|v)\/([^/]+)/.exec(url.pathname);
    if (m) { id = m[2]; shorts = m[1] === "shorts"; }
    else if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return "";
  if (label === undefined) return "yes";
  const t = url.searchParams.get("t") || url.searchParams.get("start") || "";
  const tm = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t);
  const start = tm ? (+tm[1] || 0) * 3600 + (+tm[2] || 0) * 60 + (+tm[3] || 0) : 0;
  const src = `https://www.youtube-nocookie.com/embed/${id}?rel=0${start ? "&amp;start=" + start : ""}`;
  return `<span class="yt${shorts ? " shorts" : ""}"><iframe src="${src}" title="${label || "YouTube 동영상"}" loading="lazy" ` +
    `allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ` +
    `referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></span>`;
}

function inline(s) {
  // 만들어 낸 HTML(코드·미디어·링크)은 자리표시(\0번호\0)로 빼 두었다가 마지막에 되돌린다.
  // 그래야 뒤따르는 링크·강조 정규식이 이미 만든 태그 속(속성값 등)을 건드리지 않는다.
  const keep = [];
  const hold = (h) => "\u0000" + (keep.push(h) - 1) + "\u0000";
  const emph = (t) => t
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = String(s).replace(/\u0000/g, "");
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = esc(s);
  // ![설명](주소) : 유튜브 주소면 유튜브 재생기, .mp4 / .webm 이면 동영상, 아니면 이미지
  // 설명에는 [ ] 나 다른 자리표시가 들어갈 수 없다 (겹친 ![![..](..)](..) 가 속성값을 깨뜨리지 않게).
  s = s.replace(/!\[([^[\]\u0000]*)\]\(([^)\s]+)\)/g, (_, a, u) =>
    !isSafeUrl(u) ? a
      : hold(youtube(u) ? youtube(u, a)
      : /\.(mp4|webm)(?:[?#]|$)/i.test(u)
      ? `<video src="${u}" controls preload="metadata" playsinline title="${a}">${a || "동영상"} <a href="${u}">(파일 열기)</a></video>`
      : `<img src="${u}" alt="${a}" loading="lazy">`)
  );
  // [글자](주소) : 글자 안에는 이미지 자리표시가 올 수 있다 ([![설명](이미지)](링크) = 누르는 이미지)
  s = s.replace(/\[([^[\]]+)\]\(([^)\s]+)\)/g, (_, t, u) =>
    isSafeUrl(u) ? hold(`<a href="${u}" target="_blank" rel="noopener">${emph(t)}</a>`) : t
  );
  s = emph(s);
  while (/\u0000\d+\u0000/.test(s)) s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
  return s;
}

function md(src) {
  const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  const blank = (l) => !l.trim();
  const special = /^(```|#{1,4}\s|>\s?|\s*[-*+]\s+|\s*\d+\.\s+)/;
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (blank(l)) { i++; continue; }
    let m;
    if ((m = /^```\s*([\w+-]*)\s*$/.exec(l))) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code${m[1] ? ` class="lang-${esc(m[1])}"` : ""}>${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) {
      const n = m[1].length + 1;
      out.push(`<h${n}>${inline(m[2])}</h${n}>`);
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
    if (/^>\s?/.test(l)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${md(buf.join("\n"))}</blockquote>`);
      continue;
    }
    const ordered = /^\s*\d+\.\s+/.test(l);
    if (ordered || /^\s*[-*+]\s+/.test(l)) {
      const re = ordered ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
      const items = [];
      while (i < lines.length && re.test(lines[i])) items.push(re.exec(lines[i++])[1]);
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (l.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const cells = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const head = cells(l);
      i += 2;
      const rows = [];
      while (i < lines.length && !blank(lines[i]) && lines[i].includes("|")) rows.push(cells(lines[i++]));
      out.push(
        `<div class="tbl"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") +
          `</tbody></table></div>`
      );
      continue;
    }
    const buf = [];
    while (i < lines.length && !blank(lines[i]) && !special.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join("\n")).replace(/\n/g, "<br>")}</p>`);
  }
  return out.join("\n");
}

/* ---------- front matter ---------- */
function parseFM(text) {
  text = String(text).replace(/\r\n?/g, "\n").replace(/^﻿/, "");
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(text);
  const meta = {};
  if (!m) return { meta, body: text };
  m[1].split("\n").forEach((line) => {
    const k = line.indexOf(":");
    if (k > 0 && !line.startsWith("#")) meta[line.slice(0, k).trim().toLowerCase()] = line.slice(k + 1).trim().replace(/^["']|["']$/g, "");
  });
  return { meta, body: m[2].trim() };
}
const tagList = (v) => (v ? v.split(/[,，]/).map((t) => t.trim()).filter(Boolean) : []);
const tagsHTML = (tags) => (tags && tags.length ? `<div class="ptags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : "");

/* ---------- 목록 (blog / news) ---------- */
const blogItem = (i) =>
  `<li class="pitem"><div class="pmeta">${esc(i.date)}${i.author ? " · " + esc(i.author) : ""}</div>` +
  `<h2><a href="post.html?p=${encodeURIComponent(i.slug)}">${esc(i.title)}</a></h2>` +
  `<p class="psum">${esc(i.summary || "")}</p>${tagsHTML(i.tags)}</li>`;

const newsItem = (i) =>
  `<li class="pitem"><div class="pmeta">${esc(i.date)}${i.source ? " · " + esc(i.source) : ""}</div>` +
  `<h2><a href="post.html?type=news&p=${encodeURIComponent(i.slug)}">${esc(i.title)}</a></h2>` +
  `<p class="psum">${esc(i.summary || "")}</p>${tagsHTML(i.tags)}</li>`;

async function initList(dir, render) {
  const box = $("#list");
  let items = [];
  try {
    const r = await fetch(`${dir}/index.json`, { cache: "no-cache" });
    if (r.ok) items = await r.json();
  } catch (e) {}
  if (!items.length) {
    box.innerHTML = `<li class="none">아직 등록된 글이 없습니다.</li>`;
    return;
  }
  const tags = [...new Set(items.flatMap((i) => i.tags || []))];
  const bar = $("#filters");
  bar.innerHTML =
    [`<button type="button" class="tab" data-tag="">전체<span class="n">${items.length}</span></button>`]
      .concat(
        tags.map(
          (t) =>
            `<button type="button" class="tab" data-tag="${esc(t)}">${esc(t)}<span class="n">${items.filter((i) => (i.tags || []).includes(t)).length}</span></button>`
        )
      )
      .join("");
  let cur = "";
  const draw = () => {
    const list = cur ? items.filter((i) => (i.tags || []).includes(cur)) : items;
    box.innerHTML = list.map(render).join("");
    bar.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tag === cur)));
  };
  bar.addEventListener("click", (e) => {
    const b = e.target.closest(".tab");
    if (b) { cur = b.dataset.tag; draw(); }
  });
  draw();
}

/* ---------- 글 상세 (blog: posts/, news: news/) ---------- */
async function initPost() {
  const box = $("#post");
  const q = new URLSearchParams(location.search);
  const isNews = q.get("type") === "news";
  const dir = isNews ? "news" : "posts";
  const listPage = isNews ? "news.html" : "blog.html";
  const notFound = `<p class="none">글을 찾을 수 없습니다. <a href="${listPage}">${isNews ? "뉴스" : "블로그"} 목록으로</a></p>`;
  document.querySelectorAll(".top nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === listPage));
  const slug = q.get("p") || "";
  if (!/^[\w.-]+$/.test(slug)) { box.innerHTML = notFound; return; }
  let text;
  try {
    const r = await fetch(`${dir}/${slug}.md`, { cache: "no-cache" });
    if (!r.ok) throw new Error();
    text = await r.text();
  } catch (e) { box.innerHTML = notFound; return; }
  const { meta, body } = parseFM(text);
  const title = meta.title || slug;
  document.title = `${title} · CheongA`;
  const by = isNews ? meta.source : meta.author;
  const link = isNews && meta.url && /^https?:\/\//i.test(meta.url) ? meta.url : "";
  box.innerHTML =
    `<p class="pmeta">${esc(meta.date || "")}${by ? " · " + esc(by) : ""}</p>` +
    `<h1>${esc(title)}</h1>${tagsHTML(tagList(meta.tags))}` +
    `<article class="prose">${md(body)}</article>` +
    (link ? `<p class="src"><a href="${esc(link)}" target="_blank" rel="noopener">원문 보기 ↗</a></p>` : "") +
    `<p class="back"><a href="${listPage}">← ./${isNews ? "news" : "blog"}</a></p>`;
}

const PAGE = document.body.dataset.page;
if (PAGE === "blog") initList("posts", blogItem);
else if (PAGE === "news") initList("news", newsItem);
else if (PAGE === "post") initPost();
