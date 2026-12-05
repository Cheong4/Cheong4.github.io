/* CheongA 관리자 화면. posts.js 의 $, esc, md 를 같이 쓴다. */
const API = "/api/admin";
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const view = $("#view");
let ME = null;
let dirty = false;
const show = (...kids) => view.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));

/* ---------- 공통 ---------- */
async function call(method, path, body, blob) {
  const opt = { method, headers: { "X-Requested-With": "cheonga-admin" }, credentials: "same-origin" };
  if (blob) {
    opt.body = blob;
    opt.headers["Content-Type"] = blob.type || "application/octet-stream";
  } else if (body !== undefined) {
    opt.body = JSON.stringify(body);
    opt.headers["Content-Type"] = "application/json";
  }
  let r;
  try {
    r = await fetch(API + path, opt);
  } catch {
    throw new Error("서버에 연결하지 못했습니다. 로그인이 만료되었다면 새로고침하세요.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("err", isErr);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isErr ? 6000 : 2500);
}

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else if (k === "checked" || k === "disabled") e[k] = !!v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : String(kid));
  return e;
}
const btn = (label, onclick, cls = "") => el("button", { type: "button", class: `btn ${cls}`, onclick }, label);
const field = (label, input) => el("label", { class: "field" }, el("span", {}, label), input);
const input = (value = "", attrs = {}) => el("input", { type: "text", value, ...attrs });
const splitTags = (s) => s.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const isAdmin = () => ME && ME.role === "admin";

function guard(fn) {
  return async (...a) => {
    try {
      await fn(...a);
    } catch (e) {
      toast(e.message, true);
    }
  };
}

window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});

/* ---------- 이미지: 브라우저에서 다시 그려 EXIF 등을 지우고 올린다 ---------- */
function pickFile(accept = "image/png,image/jpeg,image/webp,image/gif") {
  return new Promise((resolve) => {
    const f = el("input", { type: "file", accept });
    f.addEventListener("change", () => resolve(f.files[0] || null));
    f.click();
  });
}

async function reencode(file) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("PNG, JPEG, WebP, GIF 이미지만 올릴 수 있습니다");
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const cv = el("canvas");
  cv.width = Math.round(bmp.width * scale);
  cv.height = Math.round(bmp.height * scale);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  let blob = await new Promise((r) => cv.toBlob(r, "image/webp", 0.88));
  if (!blob || blob.type !== "image/webp") blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  if (blob.size > 5 * 1024 * 1024) throw new Error("이미지가 너무 큽니다 (5MB 이하)");
  return blob;
}

async function uploadImage() {
  const file = await pickFile();
  if (!file) return null;
  toast("이미지 올리는 중...");
  const { url } = await call("POST", "/uploads", undefined, await reencode(file));
  toast("이미지를 올렸습니다");
  return url;
}

/* ---------- 동영상: MP4·WebM 을 그대로 올린다 (진행률 표시를 위해 XHR 사용) ---------- */
const MAX_VIDEO = 90 * 1024 * 1024;

async function uploadVideo() {
  const file = await pickFile("video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov");
  if (!file) return null;
  if (!/\.(mp4|webm|mov)$/i.test(file.name) && !/^video\/(mp4|webm|quicktime)$/.test(file.type)) throw new Error("MP4, WebM 동영상만 올릴 수 있습니다");
  if (file.size > MAX_VIDEO) throw new Error(`동영상이 너무 큽니다 (${(file.size / 1048576).toFixed(0)}MB, 90MB 이하)`);
  if (!confirm("동영상은 이미지와 달리 촬영 위치·기기 정보 같은 메타데이터가 지워지지 않고 그대로 공개됩니다.\n화면 녹화처럼 위치 정보가 없는 영상인지 확인하셨나요?")) return null;
  const data = await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", API + "/uploads");
    x.setRequestHeader("X-Requested-With", "cheonga-admin");
    x.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    x.upload.onprogress = (e) => e.lengthComputable && toast(`동영상 올리는 중... ${Math.floor((e.loaded / e.total) * 100)}%`);
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch {}
      x.status >= 200 && x.status < 300 ? resolve(d) : reject(new Error(d.error || `HTTP ${x.status}`));
    };
    x.onerror = () => reject(new Error("서버에 연결하지 못했습니다. 로그인이 만료되었다면 새로고침하세요."));
    toast("동영상 올리는 중... 0%");
    x.send(file);
  });
  toast("동영상을 올렸습니다");
  return data.url;
}

/* ---------- 라우팅 ---------- */
async function route() {
  const h = location.hash.replace(/^#/, "") || "blog";
  const [name, a, b] = h.split("/");
  $$("#anav a[data-view]").forEach((x) => x.classList.toggle("on", x.dataset.view === (name === "edit" ? a : name)));
  show(el("p", { class: "none" }, "loading..."));
  try {
    if (name === "blog" || name === "news") await showList(name);
    else if (name === "edit") await showEditor(a, b);
    else if (name === "site" && isAdmin()) await showSite();
    else if (name === "team" && isAdmin()) await showTeam();
    else if (name === "log" && isAdmin()) await showLog();
    else location.hash = "#blog";
  } catch (e) {
    show(el("p", { class: "none" }, e.message));
  }
}

window.addEventListener("hashchange", () => {
  if (dirty && !confirm("저장하지 않은 내용이 있습니다. 나갈까요?")) return;
  dirty = false;
  route();
});

/* ---------- 글 목록 ---------- */
async function showList(kind) {
  const rows = await call("GET", `/posts?kind=${kind}`);
  const tbody = el("tbody");
  for (const p of rows) {
    const tr = el("tr", { class: "click", onclick: () => (location.hash = `#edit/${p.kind}/${p.id}`) },
      el("td", {}, p.title, " ", p.draft ? el("span", { class: "badge draft" }, "임시") : null),
      el("td", { class: "muted" }, p.slug),
      el("td", { class: "muted" }, p.date),
      el("td", { class: "muted" }, kind === "news" ? p.source : p.author),
      el("td", { class: "muted" }, p.owner_email || "(이전 글)")
    );
    tbody.append(tr);
  }
  if (!rows.length) tbody.append(el("tr", {}, el("td", { colspan: 5, class: "muted" }, "아직 글이 없습니다.")));
  show(
    el("div", { class: "bar" }, el("h1", {}, kind === "news" ? "news" : "blog"), el("span", { class: "grow" }),
      btn("+ 새 글", () => (location.hash = `#edit/${kind}/new`), "primary")),
    el("table", { class: "atable" },
      el("thead", {}, el("tr", {}, ...["제목", "주소", "날짜", kind === "news" ? "출처" : "작성자", "올린 팀원"].map((t) => el("th", {}, t)))),
      tbody)
  );
}

/* ---------- 글 편집 ---------- */
async function showEditor(kind, id) {
  if (kind !== "blog" && kind !== "news") return (location.hash = "#blog");
  const isNew = id === "new";
  const p = isNew
    ? { kind, slug: "", title: "", date: today(), tags: [], author: ME.name || "", source: "", url: "", summary: "", body: "", draft: 1, editable: true }
    : await call("GET", `/posts/${encodeURIComponent(id)}`);
  const ro = !p.editable;

  const f = {
    title: input(p.title, { maxlength: 200, disabled: ro }),
    slug: input(p.slug, { maxlength: 80, placeholder: "예: 2026-hitcon-writeup", disabled: ro }),
    date: el("input", { type: "date", value: p.date, disabled: ro }),
    tags: input((p.tags || []).join(", "), { placeholder: "Web, Pwnable", disabled: ro }),
    author: input(p.author, { maxlength: 100, disabled: ro }),
    source: input(p.source, { maxlength: 100, disabled: ro }),
    url: el("input", { type: "url", value: p.url, placeholder: "https://", disabled: ro }),
    summary: input(p.summary, { maxlength: 300, placeholder: "비우면 본문 앞부분을 사용", disabled: ro }),
    draft: el("input", { type: "checkbox", checked: !!p.draft, disabled: ro }),
    body: el("textarea", { value: p.body, spellcheck: "false", disabled: ro }),
  };
  const preview = el("article", { class: "prose preview" });
  const draw = () => (preview.innerHTML = md(f.body.value) || '<p class="muted">미리보기</p>');
  draw();
  f.body.addEventListener("input", draw);
  Object.values(f).forEach((x) => x.addEventListener("input", () => (dirty = true)));

  const value = () => ({
    kind, title: f.title.value, slug: f.slug.value.trim(), date: f.date.value, tags: splitTags(f.tags.value),
    author: f.author.value, source: f.source.value, url: f.url.value.trim(), summary: f.summary.value, body: f.body.value, draft: f.draft.checked,
  });

  const save = guard(async () => {
    if (isNew) {
      const { id: newId } = await call("POST", "/posts", value());
      dirty = false;
      toast("저장했습니다");
      location.hash = `#edit/${kind}/${newId}`;
    } else {
      await call("PUT", `/posts/${p.id}`, value());
      dirty = false;
      toast("저장했습니다");
    }
  });
  const remove = guard(async () => {
    if (!confirm(`"${p.title}" 글을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    await call("DELETE", `/posts/${p.id}`);
    dirty = false;
    toast("삭제했습니다");
    location.hash = `#${kind}`;
  });
  // 커서 뒤에 ![설명](주소) 를 한 문단으로 넣고 '설명' 부분을 선택해 둔다.
  // 선택된 글자를 덮어쓰지 않는다: 방금 넣은 미디어의 '설명'이 선택된 채로 다른 미디어를 넣으면
  // ![![유튜브](주소)](이미지) 처럼 겹쳐 들어가 앞의 이미지가 사라지기 때문이다.
  // 커서가 이미 있는 ![..](..) 안에 있으면 그 뒤로 옮긴다.
  const insertMedia = (label, url) => {
    const t = f.body;
    const v = t.value;
    let s = t.selectionEnd ?? v.length;
    const ls = v.lastIndexOf("\n", s - 1) + 1;
    const le = v.indexOf("\n", s);
    for (const m of v.slice(ls, le < 0 ? v.length : le).matchAll(/!\[[^\]\n]*\]\([^)\s]*\)/g)) {
      const a = ls + m.index;
      if (s > a && s < a + m[0].length) { s = a + m[0].length; break; }
    }
    const before = v.slice(0, s);
    const after = v.slice(s);
    const pre = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const post = !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    t.value = before + pre + `![${label}](${url})` + post + after;
    s += pre.length;
    t.focus();
    t.setSelectionRange(s + 2, s + 2 + label.length);
    dirty = true;
    draw();
  };
  const addImage = guard(async () => {
    const url = await uploadImage();
    if (url) insertMedia("이미지 설명", url);
  });
  const addVideo = guard(async () => {
    const url = await uploadVideo();
    if (url) insertMedia("동영상 설명", url);
  });
  const addYoutube = guard(async () => {
    const url = (prompt("유튜브 주소를 붙여 넣으세요\n(예: https://youtu.be/…, https://www.youtube.com/watch?v=…, 쇼츠 주소, 시작 시각 t=90 도 됨)") || "").trim();
    if (!url) return;
    if (!youtube(url)) throw new Error("유튜브 영상 주소가 아닙니다");
    insertMedia("유튜브 동영상 설명", url);
  });
  f.body.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (!ro) save(); }
  });

  const publicLink = !isNew && !p.draft
    ? el("a", { href: `/post.html?${kind === "news" ? "type=news&" : ""}p=${encodeURIComponent(p.slug)}`, target: "_blank", rel: "noopener" }, "공개 페이지 보기 ↗")
    : null;

  show(
    el("div", { class: "bar" }, el("h1", {}, isNew ? `새 ${kind === "news" ? "뉴스" : "글"}` : p.title),
      el("span", { class: "grow" }), publicLink),
    ro ? el("p", { class: "note warn" }, "다른 팀원의 글입니다. 작성자나 관리자만 수정할 수 있습니다.") : null,
    el("div", { class: "form" },
      field("제목", f.title),
      el("div", { class: "cols" },
        field("주소 (slug, 글 주소에 쓰임)", f.slug),
        field("날짜", f.date),
        field("태그 (쉼표로 구분)", f.tags)),
      kind === "news"
        ? el("div", { class: "cols" }, field("출처", f.source), field("원문 주소", f.url))
        : el("div", { class: "cols" }, field("작성자 (화면에 보이는 이름)", f.author)),
      field("요약 (목록에 보이는 한 줄)", f.summary),
      el("label", { class: "check" }, f.draft, "임시 저장 (공개 목록에 안 보임)"),
      el("div", { class: "bar" }, el("span", { class: "muted small" }, "본문 (마크다운) · Ctrl+S 저장"), el("span", { class: "grow" }),
        ro ? null : btn("이미지 올리기", addImage, "small"),
        ro ? null : btn("동영상 올리기", addVideo, "small"),
        ro ? null : btn("유튜브 넣기", addYoutube, "small")),
      el("div", { class: "editor" }, f.body, preview),
      el("div", { class: "actions" },
        ro ? null : btn(isNew ? "만들기" : "저장", save, "primary"),
        btn("목록으로", () => (location.hash = `#${kind}`)),
        el("span", { class: "grow" }),
        !isNew && !ro ? btn("삭제", remove, "danger") : null,
        !isNew ? el("span", { class: "muted small" }, `올린 팀원 ${p.owner_email || "(이전 글)"} · 수정 ${p.updated_at}`) : null)
    )
  );
}

/* ---------- 사이트 정보 (관리자) ---------- */
function rowsEditor(fields, items, cols) {
  const list = el("div", { class: "rows" });
  const add = (item = {}) => {
    const inputs = fields.map((f) => f.options
      ? el("select", { "data-key": f.key, "aria-label": f.label },
          ...f.options.map(([v, t]) => el("option", { value: v, selected: String(item[f.key] ?? "") === v ? "" : undefined }, t)))
      : input(item[f.key] ?? "", { placeholder: f.label, "data-key": f.key, "aria-label": f.label }));
    const row = el("div", { class: "row" }, ...inputs,
      el("div", { class: "tools" },
        btn("↑", () => row.previousElementSibling && list.insertBefore(row, row.previousElementSibling), "small"),
        btn("↓", () => row.nextElementSibling && list.insertBefore(row.nextElementSibling, row), "small"),
        btn("삭제", () => { row.remove(); dirty = true; }, "small danger")));
    row.style.setProperty("--cols", cols);
    list.append(row);
    return row;
  };
  items.forEach((i) => add(i));
  const wrap = el("div", { class: "rows" }, list, el("div", {}, btn("+ 추가", () => { add(); dirty = true; }, "small")));
  wrap.value = () =>
    $$(".row", list)
      .map((r) => Object.fromEntries($$("[data-key]", r).map((i) => [i.dataset.key, i.value.trim()])))
      .filter((o) => fields.some((f) => !f.options && o[f.key]));
  return wrap;
}

function membersEditor(members) {
  const list = el("div", { class: "rows" });
  const add = (m = { name: "", role: "Member", bio: "", skills: [], photo: "images/member.png", links: {} }) => {
    const f = {
      name: input(m.name, { placeholder: "이름 / 핸들" }),
      role: input(m.role, { placeholder: "역할" }),
      bio: input(m.bio, { placeholder: "한 줄 소개" }),
      skills: input((m.skills || []).join(", "), { placeholder: "Web, Pwnable" }),
      photo: input(m.photo, { placeholder: "images/member.png 또는 /uploads/..." }),
      links: el("textarea", { rows: 2, placeholder: "GitHub https://github.com/아이디\nBlog https://...",
        value: Object.entries(m.links || {}).map(([k, v]) => `${k} ${v}`).join("\n") }),
    };
    const img = el("img", { alt: "", src: m.photo ? (/^(https:|\/)/.test(m.photo) ? m.photo : "/" + m.photo) : "" });
    f.photo.addEventListener("input", () => (img.src = f.photo.value && (/^(https:|\/)/.test(f.photo.value) ? f.photo.value : "/" + f.photo.value)));
    const card = el("div", { class: "member" },
      el("div", { class: "head" }, img, el("div", { class: "grow cols" }, field("이름", f.name), field("역할", f.role)),
        el("div", { class: "tools" },
          btn("↑", () => card.previousElementSibling && list.insertBefore(card, card.previousElementSibling), "small"),
          btn("↓", () => card.nextElementSibling && list.insertBefore(card.nextElementSibling, card), "small"),
          btn("삭제", () => { if (confirm("이 멤버를 목록에서 뺄까요?")) { card.remove(); dirty = true; } }, "small danger"))),
      field("소개", f.bio),
      el("div", { class: "cols" }, field("분야 (쉼표로 구분)", f.skills),
        field("사진", el("div", { class: "row one" }, f.photo,
          btn("올리기", guard(async () => { const u = await uploadImage(); if (u) { f.photo.value = u; img.src = u; dirty = true; } }), "small")))),
      field("링크 (한 줄에 하나: 이름 주소)", f.links));
    card.read = () => ({
      name: f.name.value.trim(), role: f.role.value.trim(), bio: f.bio.value.trim(), skills: splitTags(f.skills.value), photo: f.photo.value.trim(),
      links: Object.fromEntries(f.links.value.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
        const i = l.search(/\s/);
        return i > 0 ? [l.slice(0, i), l.slice(i).trim()] : [l, ""];
      })),
    });
    list.append(card);
  };
  members.forEach(add);
  const wrap = el("div", { class: "rows" }, list, el("div", {}, btn("+ 멤버 추가", () => { add(); dirty = true; }, "small")));
  wrap.value = () => $$(".member", list).map((c) => c.read()).filter((m) => m.name);
  return wrap;
}

async function showSite() {
  const { site, updated_at, updated_by } = await call("GET", "/site");
  const s = site || { name: "CheongA", contact: [], stats: [], tags: [], history: [], members: [] };
  const f = {
    name: input(s.name), handle: input(s.handle), slogan: input(s.slogan), desc: input(s.desc),
    about: el("textarea", { rows: 4, value: s.about || "" }),
    tags: input((s.tags || []).join(", ")),
  };
  const stats = rowsEditor([{ key: "value", label: "값" }, { key: "label", label: "이름" }], s.stats || [], "120px 1fr");
  const contact = rowsEditor([{ key: "label", label: "이름" }, { key: "url", label: "주소 (https:// 또는 mailto:)" }], s.contact || [], "160px 1fr");
  const history = rowsEditor([{ key: "date", label: "YYYY.MM" }, { key: "title", label: "제목" }, { key: "desc", label: "설명" },
    { key: "place", label: "순위 (메달)", options: [["", "순위 없음"], ["1", "🥇 1등"], ["2", "🥈 2등"], ["3", "🥉 3등"]] }], s.history || [], "110px 1fr 1fr 120px");
  const members = membersEditor(s.members || []);

  const save = guard(async () => {
    await call("PUT", "/site", {
      name: f.name.value, handle: f.handle.value, slogan: f.slogan.value, desc: f.desc.value, about: f.about.value,
      tags: splitTags(f.tags.value), stats: stats.value(), contact: contact.value(), history: history.value(), members: members.value(),
    });
    dirty = false;
    toast("저장했습니다. 메인 페이지에 바로 반영됩니다.");
  });
  const rankingBox = el("span", { class: "muted small" });
  fetch("/ranking.json", { cache: "no-cache" }).then((r) => r.json()).then((r) => {
    rankingBox.textContent = `현재 CTFtime ${r.year}: Global #${r.global} · ${r.countryName} #${r.country} · ${r.updated} 갱신`;
  }).catch(() => {});
  const refresh = guard(async () => {
    const r = await call("POST", "/ranking/refresh");
    rankingBox.textContent = `현재 CTFtime ${r.year}: Global #${r.global} · ${r.countryName} #${r.country} · ${r.updated} 갱신`;
    toast("CTFtime 순위를 갱신했습니다");
  });

  show(
    el("div", { class: "bar" }, el("h1", {}, "site"), el("span", { class: "grow" }),
      el("span", { class: "muted small" }, updated_at ? `마지막 수정 ${updated_at} · ${updated_by}` : "")),
    el("div", { class: "form", oninput: () => (dirty = true) },
      el("section", { class: "group" }, el("h2", {}, "기본 정보"),
        el("div", { class: "cols" }, field("팀 이름", f.name), field("핸들", f.handle)),
        field("슬로건 (첫 화면 타이핑 문구)", f.slogan), field("한 줄 소개", f.desc), field("소개 (about)", f.about),
        field("분야 태그 (쉼표로 구분)", f.tags)),
      el("section", { class: "group" }, el("h2", {}, "통계 카드"),
        el("p", { class: "muted small" }, "CTFtime 순위 카드 2개는 자동으로 붙습니다."), stats,
        el("div", { class: "bar" }, rankingBox, el("span", { class: "grow" }), btn("CTFtime 순위 지금 갱신", refresh, "small"))),
      el("section", { class: "group" }, el("h2", {}, "연혁"), el("p", { class: "muted small" }, "화면에서는 날짜순으로 자동 정렬됩니다."), history),
      el("section", { class: "group" }, el("h2", {}, "멤버"), members),
      el("section", { class: "group" }, el("h2", {}, "연락처"), contact),
      el("div", { class: "actions" }, btn("저장", save, "primary"), el("a", { href: "/", target: "_blank", rel: "noopener" }, "메인 페이지 보기 ↗")))
  );
}

/* ---------- 팀원 (관리자) ---------- */
async function showTeam() {
  const users = await call("GET", "/users");
  const roleSelect = (v) => el("select", {}, ...["member", "admin"].map((r) => el("option", { value: r, selected: r === v ? "" : null }, r === "admin" ? "관리자" : "팀원")));
  const tbody = el("tbody");
  for (const u of users) {
    const name = input(u.name, { "aria-label": "이름" });
    const role = roleSelect(u.role);
    tbody.append(el("tr", {},
      el("td", {}, u.email, u.email === ME.email ? el("span", { class: "muted" }, " (나)") : null),
      el("td", {}, name), el("td", {}, role),
      el("td", {},
        btn("저장", guard(async () => { await call("PUT", `/users/${encodeURIComponent(u.email)}`, { name: name.value, role: role.value }); toast("저장했습니다"); }), "small"), " ",
        u.email === ME.email ? null : btn("삭제", guard(async () => {
          if (!confirm(`${u.email} 을(를) 팀원 명단에서 뺄까요?`)) return;
          await call("DELETE", `/users/${encodeURIComponent(u.email)}`); toast("삭제했습니다"); route();
        }), "small danger"))));
  }
  const nEmail = el("input", { type: "email", placeholder: "team@example.com" });
  const nName = input("", { placeholder: "이름 (선택)" });
  const nRole = roleSelect("member");
  const addUser = guard(async () => {
    await call("POST", "/users", { email: nEmail.value, name: nName.value, role: nRole.value });
    toast("추가했습니다");
    route();
  });
  show(
    el("div", { class: "bar" }, el("h1", {}, "team")),
    el("p", { class: "note" }, "여기에 등록한 이메일만 관리자 화면에 들어올 수 있습니다. Cloudflare Access 허용 목록에도 같은 이메일을 넣어야 로그인 화면을 통과합니다."),
    !users.length ? el("p", { class: "note warn" }, "아직 등록된 팀원이 없습니다. 지금은 BOOTSTRAP_ADMINS 설정으로 들어와 있으니, 본인 이메일부터 관리자로 추가하세요.") : null,
    el("table", { class: "atable" }, el("thead", {}, el("tr", {}, ...["이메일", "이름", "역할", ""].map((t) => el("th", {}, t)))), tbody),
    el("section", { class: "group" }, el("h2", {}, "팀원 추가"),
      el("div", { class: "cols" }, field("이메일", nEmail), field("이름", nName), field("역할", nRole)),
      el("div", {}, btn("추가", addUser, "primary")))
  );
}

/* ---------- 작업 기록 (관리자) ---------- */
async function showLog() {
  const rows = await call("GET", "/audit");
  show(
    el("div", { class: "bar" }, el("h1", {}, "log"), el("span", { class: "muted small" }, "최근 200건")),
    el("table", { class: "atable" },
      el("thead", {}, el("tr", {}, ...["시각 (UTC)", "팀원", "작업", "대상", "내용"].map((t) => el("th", {}, t)))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, el("td", { class: "muted" }, r.at), el("td", {}, r.email), el("td", {}, r.action),
        el("td", { class: "muted" }, r.target), el("td", { class: "muted" }, r.detail)))))
  );
}

/* ---------- 시작 ---------- */
(async () => {
  try {
    ME = await call("GET", "/me");
  } catch (e) {
    $("#whoami").textContent = e.message;
    show();
    return;
  }
  $("#whoami").textContent = `${ME.email} · ${isAdmin() ? "관리자" : "팀원"}`;
  if (isAdmin()) $$("#anav [data-admin]").forEach((a) => (a.hidden = false));
  route();
})();
