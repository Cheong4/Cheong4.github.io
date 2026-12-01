// 관리자 API 로 들어오는 값 검증. 통과하면 정리된 값을, 아니면 오류 메시지를 던진다.

export class BadInput extends Error {}

const fail = (msg) => {
  throw new BadInput(msg);
};

/** 한 줄 문자열: 줄바꿈 제거, 길이 제한 */
export function line(v, name, max, { required = false } = {}) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") fail(`${name}: 문자열이어야 합니다`);
  v = v.replace(/[\r\n\t]+/g, " ").trim();
  if (required && !v) fail(`${name}: 비어 있습니다`);
  if (v.length > max) fail(`${name}: ${max}자 이하로 적어 주세요`);
  return v;
}

function text(v, name, max) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") fail(`${name}: 문자열이어야 합니다`);
  v = v.replace(/\r\n?/g, "\n");
  if (v.length > max) fail(`${name}: ${max}자 이하로 적어 주세요`);
  return v;
}

function list(v, name, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail(`${name}: 목록이어야 합니다`);
  if (v.length > max) fail(`${name}: ${max}개 이하로 넣어 주세요`);
  return v;
}

function obj(v, name) {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail(`${name}: 형식이 잘못되었습니다`);
  return v;
}

/** 외부 링크: http(s)·mailto 만 허용 (javascript: 등 차단) */
export function linkUrl(v, name, { allowMailto = true, allowEmpty = true } = {}) {
  v = line(v, name, 500);
  if (!v) {
    if (allowEmpty) return "";
    fail(`${name}: 비어 있습니다`);
  }
  const ok = allowMailto ? /^(https?:\/\/|mailto:)[^\s"'<>]+$/i : /^https?:\/\/[^\s"'<>]+$/i;
  if (!ok.test(v)) fail(`${name}: http(s)${allowMailto ? " 또는 mailto" : ""} 주소만 쓸 수 있습니다`);
  return v;
}

/** 이미지 경로: 사이트 안 상대 경로, /uploads/..., https 주소 */
function imagePath(v, name) {
  v = line(v, name, 500);
  if (!v) return "";
  if (/^https:\/\/[^\s"'<>]+$/i.test(v)) return v;
  if (/^\/?[\w./-]+$/.test(v) && !v.includes("..") && !v.startsWith("//")) return v;
  fail(`${name}: 사이트 안 경로나 https 주소만 쓸 수 있습니다`);
}

export const SLUG_RE = /^[A-Za-z0-9][\w.-]{0,79}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validatePost(input) {
  obj(input, "글");
  const kind = input.kind;
  if (kind !== "blog" && kind !== "news") fail("kind: blog 또는 news 여야 합니다");
  const slug = line(input.slug, "주소(slug)", 80, { required: true });
  if (!SLUG_RE.test(slug) || slug.endsWith(".md") || slug === "index.json" || slug === "index")
    fail("주소(slug): 영문·숫자·-·_·. 만 쓸 수 있습니다 (예: 2026-hitcon-writeup)");
  const date = line(input.date, "날짜", 10);
  if (date && !DATE_RE.test(date)) fail("날짜: YYYY-MM-DD 형식으로 적어 주세요");
  const tags = list(input.tags, "태그", 20)
    .map((t, i) => line(t, `태그 ${i + 1}`, 40).replace(/[,，]/g, " ").trim())
    .filter(Boolean);
  return {
    kind,
    slug,
    title: line(input.title, "제목", 200, { required: true }),
    date,
    tags: [...new Set(tags)],
    author: line(input.author, "작성자", 100),
    source: line(input.source, "출처", 100),
    url: linkUrl(input.url, "원문 주소", { allowMailto: false }),
    summary: line(input.summary, "요약", 300),
    body: text(input.body, "본문", 200_000),
    draft: input.draft ? 1 : 0,
  };
}

export function validateSite(input) {
  obj(input, "사이트 정보");
  const contact = list(input.contact, "연락처", 20).map((c, i) => {
    obj(c, `연락처 ${i + 1}`);
    return { label: line(c.label, `연락처 ${i + 1} 이름`, 50, { required: true }), url: linkUrl(c.url, `연락처 ${i + 1} 주소`, { allowEmpty: false }) };
  });
  const stats = list(input.stats, "통계", 12).map((s, i) => {
    obj(s, `통계 ${i + 1}`);
    return { value: line(String(s.value ?? ""), `통계 ${i + 1} 값`, 20, { required: true }), label: line(s.label, `통계 ${i + 1} 이름`, 50, { required: true }) };
  });
  const tags = list(input.tags, "분야 태그", 40).map((t, i) => line(t, `분야 태그 ${i + 1}`, 50, { required: true }));
  const history = list(input.history, "연혁", 500).map((h, i) => {
    obj(h, `연혁 ${i + 1}`);
    const date = line(h.date, `연혁 ${i + 1} 날짜`, 20);
    if (date && !/^\d{4}(\.\d{1,2})?$/.test(date)) fail(`연혁 ${i + 1} 날짜: YYYY.MM 형식으로 적어 주세요`);
    const out = { date, title: line(h.title, `연혁 ${i + 1} 제목`, 200, { required: true }), desc: line(h.desc, `연혁 ${i + 1} 설명`, 300) };
    // place: 1·2·3 이면 공개 화면에서 제목 앞에 메달 표시. 비우면 표시 없음.
    const place = h.place === undefined || h.place === null ? "" : String(h.place).trim();
    if (place) {
      if (!/^[123]$/.test(place)) fail(`연혁 ${i + 1} 순위: 1, 2, 3 중 하나이거나 비워 두세요`);
      out.place = Number(place);
    }
    return out;
  });
  const members = list(input.members, "멤버", 100).map((m, i) => {
    obj(m, `멤버 ${i + 1}`);
    const n = `멤버 ${i + 1}`;
    const links = {};
    for (const [k, v] of Object.entries(m.links && typeof m.links === "object" && !Array.isArray(m.links) ? m.links : {}).slice(0, 10)) {
      links[line(k, `${n} 링크 이름`, 30, { required: true })] = linkUrl(v, `${n} 링크 주소`, { allowEmpty: false });
    }
    return {
      name: line(m.name, `${n} 이름`, 80, { required: true }),
      role: line(m.role, `${n} 역할`, 50),
      bio: line(m.bio, `${n} 소개`, 300),
      skills: list(m.skills, `${n} 분야`, 20).map((s, j) => line(s, `${n} 분야 ${j + 1}`, 30, { required: true })),
      photo: imagePath(m.photo, `${n} 사진`),
      links,
    };
  });
  return {
    name: line(input.name, "팀 이름", 50, { required: true }),
    handle: line(input.handle, "핸들", 50),
    slogan: line(input.slogan, "슬로건", 120),
    desc: line(input.desc, "한 줄 소개", 300),
    about: text(input.about, "소개", 3000).trim(),
    contact,
    stats,
    tags,
    history,
    members,
  };
}

export function validateUser(input, { requireEmail = true } = {}) {
  obj(input, "팀원");
  const out = {};
  if (requireEmail) {
    const email = line(input.email, "이메일", 200, { required: true }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("이메일 형식이 아닙니다");
    out.email = email;
  }
  if (input.role !== "member" && input.role !== "admin") fail("역할: member 또는 admin 이어야 합니다");
  out.role = input.role;
  out.name = line(input.name, "이름", 80);
  return out;
}
