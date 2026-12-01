-- 팀원 (로그인은 Cloudflare Access, 역할은 여기서 관리)
CREATE TABLE users (
  email      TEXT PRIMARY KEY,            -- 소문자로 저장
  name       TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL CHECK (role IN ('member', 'admin')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 사이트 설정 문서 (key = 'site' → 기존 data.json, 'ranking' → 기존 ranking.json)
CREATE TABLE kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,               -- JSON
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_by TEXT
);

-- 블로그·뉴스 글
CREATE TABLE posts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL CHECK (kind IN ('blog', 'news')),
  slug         TEXT NOT NULL,
  title        TEXT NOT NULL,
  date         TEXT NOT NULL DEFAULT '',  -- YYYY-MM-DD
  tags         TEXT NOT NULL DEFAULT '[]',-- JSON 배열
  author       TEXT NOT NULL DEFAULT '',  -- 화면에 보이는 작성자 (blog)
  source       TEXT NOT NULL DEFAULT '',  -- 출처 (news)
  url          TEXT NOT NULL DEFAULT '',  -- 원문 주소 (news)
  summary      TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',  -- 마크다운
  draft        INTEGER NOT NULL DEFAULT 0,
  owner_email  TEXT,                      -- 작성한 팀원 (권한 확인용)
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (kind, slug)
);
CREATE INDEX posts_list ON posts (kind, draft, date DESC);

-- 업로드한 이미지 (파일 본체는 R2)
CREATE TABLE uploads (
  key          TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  owner_email  TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 관리 작업 기록
CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  email      TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT NOT NULL DEFAULT '',
  detail     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX audit_at ON audit_log (at DESC);
