# Cloudflare 배포 가이드

GitHub Pages 정적 사이트를 Cloudflare Workers(무료 플랜)로 옮기는 순서입니다.
화면(HTML/CSS/JS)은 정적 파일로 그대로 올라가고, 관리 기능과 데이터만 Worker·D1·R2가 맡습니다.

```
방문자 ─┬─ 정적 파일 (index.html, style.css, app.js ...)          ← 요청 무제한
        └─ Worker ─┬─ /data.json, /ranking.json, /posts/*, /news/*  ← D1 에서 읽음 (기존과 같은 형식)
                   ├─ /uploads/*                                     ← R2 이미지
                   └─ /admin/, /api/admin/*                          ← Cloudflare Access 로그인 + 토큰 재검증
예약 작업(Cron) ─ 매일 03:17 UTC CTFtime 순위 → D1
```

## 0. 미리 준비 (대시보드)

1. Cloudflare 계정 (팀 공용, 2단계 인증 켜기)
2. **Add a domain** → 구매한 도메인 추가 → Free 플랜 → 가비아/후이즈에서 네임서버를 Cloudflare 가 알려 준 2개로 변경
3. **R2** 메뉴에서 R2 활성화
4. **Zero Trust** 메뉴에서 팀 이름 정하기 → Free 플랜 (팀 도메인 `<팀이름>.cloudflareaccess.com`)

## 1. 로컬 준비

```powershell
npm install
npx wrangler login
```

> 이 PC 는 Windows 응용 프로그램 제어 정책 때문에 `workerd.exe`(wrangler dev 의 로컬 실행기)가 막혀 있습니다.
> 로컬 확인은 `npm run dev:node` (Node 로 D1·R2 를 흉내 내는 서버, http://localhost:8787) 를 씁니다.
> `wrangler deploy`, `wrangler d1 ... --remote` 는 workerd 없이 동작합니다.

## 2. D1·R2 만들기

```powershell
npx wrangler d1 create cheonga
```

출력된 `database_id` 를 `wrangler.jsonc` 의 `d1_databases[0].database_id` 에 넣습니다.

```powershell
npx wrangler r2 bucket create cheonga-uploads
```

## 3. DB 만들고 기존 내용 넣기

```powershell
npm run db:migrate:remote
```

```powershell
npm run db:seed:remote
```

`data.json`, `ranking.json`, `posts/*.md`, `news/*.md` 가 DB 로 들어갑니다.
이후로는 **웹 관리자 화면에서 고친 내용이 기준**입니다. 시드를 다시 돌리면 같은 주소의 글을 파일 내용으로 덮어쓰니 주의하세요.

## 4. 처음 관리자 지정 (secret)

저장소가 공개라 이메일은 설정 파일이 아니라 secret 으로 넣습니다. 쉼표로 여러 명 가능.

```powershell
npx wrangler secret put BOOTSTRAP_ADMINS
```

## 5. 첫 배포

```powershell
npm run deploy
```

`https://cheonga-site.<계정>.workers.dev` 에서 메인·블로그·뉴스가 보이는지 확인합니다.
(이 시점의 `/admin/` 은 Access 설정 전이라 401 이 정상입니다.)

## 6. 도메인 연결

Workers & Pages → `cheonga-site` → Settings → **Domains & Routes** → Add → **Custom domain** → 구매한 도메인 (필요하면 `www.` 도 추가).

## 7. Cloudflare Access (팀원 로그인)

Zero Trust → Access → Applications → **Add an application** → **Self-hosted**

| 항목 | 값 |
|---|---|
| Application name | CheongA admin |
| Session duration | 24 hours |
| Public hostname 1 | `<도메인>` / path `admin` |
| Public hostname 2 | `<도메인>` / path `api/admin` |
| Policy | Action **Allow**, Include → **Emails** → 팀원 이메일 |
| Login methods | One-time PIN(이메일 코드) 또는 GitHub |

저장 후 애플리케이션의 **Overview → Application Audience (AUD) Tag** 를 복사해 `wrangler.jsonc` 에 넣고 다시 배포합니다.

```jsonc
"ACCESS_TEAM_DOMAIN": "<팀이름>.cloudflareaccess.com",
"ACCESS_AUD": "<AUD Tag>",
```

```powershell
npm run deploy
```

## 8. 팀원 등록

`https://<도메인>/admin/` → 로그인 → **./team** 에서 본인과 팀원을 추가합니다.

- Access 허용 목록(7번)과 **./team** 명단 둘 다에 있어야 들어올 수 있습니다.
- 관리자: 글 전체, 사이트 정보(소개·멤버·연혁), 팀원 관리, 작업 기록
- 팀원: 글 작성, 자기 글 수정·삭제

모두 등록했으면 `BOOTSTRAP_ADMINS` 는 지워도 됩니다: `npx wrangler secret delete BOOTSTRAP_ADMINS`

## 9. 마무리 (전환 후)

완료:
- `wrangler.jsonc` 의 `"workers_dev": false` 로 workers.dev 주소를 닫음
- GitHub Actions 의 `update-ctftime.yml`, `build-index.yml` 삭제 (순위·글은 이제 Worker 와 D1 이 관리)
- GitHub Pages(`cheong4.github.io`)로 들어오면 `gh-redirect.js` 가 같은 경로의 `cheong4.com` 으로 보냄
  (저장소 루트가 Cloudflare 정적 파일이기도 해서 `index.html` 을 바꾸지 않고 스크립트로 처리)

남은 것 (대시보드):
- WAF → Rate limiting rules (무료 1개): `/api/admin` 경로에 IP 당 요청 수 제한
- ./team 에 관리자를 등록한 뒤 `npx wrangler secret delete BOOTSTRAP_ADMINS`
- 자동 배포를 원하면: Workers & Pages → `cheonga-site` → Settings → Builds → GitHub 저장소 연결 (Deploy command: `npx wrangler deploy`)

## 개발

| 명령 | 하는 일 |
|---|---|
| `npm run dev:node` | 로컬 서버 (http://localhost:8787, `.dev.vars` 의 DEV_USER_EMAIL 로 자동 로그인) |
| `npm test` | 권한·검증·공개 데이터 테스트 |
| `npm run dev` | wrangler dev (workerd 가 실행되는 PC 에서만) |

로컬 서버를 처음 쓰려면 `.dev.vars.example` 을 `.dev.vars` 로 복사합니다. 로컬 DB 는 `.wrangler/node-dev.sqlite` 이고, 지우면 다음 실행 때 다시 시드됩니다.

## 무료 한도 (2026년 11월 기준)

정적 파일 요청 무제한 · Workers 하루 10만 요청, 요청당 CPU 10ms · D1 DB 500MB, 하루 500만 행 읽기 · R2 10GB · Access 50명.
Worker 번들은 gzip 약 33KB 로 무료 플랜 한도(3MB) 안입니다.
