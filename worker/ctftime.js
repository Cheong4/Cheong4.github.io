// CTFtime 팀 순위를 받아 기존 ranking.json 과 같은 모양으로 D1(kv: ranking)에 저장한다.
// 예전 GitHub Actions 워크플로(update-ctftime.yml, 삭제됨)를 대체한다.

export function toRanking(team, teamId, today = new Date()) {
  let ratings = team.rating || {};
  if (Array.isArray(ratings)) ratings = Object.assign({}, ...ratings);
  const years = Object.keys(ratings);
  if (!years.length) throw new Error("CTFtime 응답에 rating 이 없습니다");
  let year = String(today.getUTCFullYear());
  if (!(year in ratings)) year = years.sort().at(-1);
  const r = ratings[year];
  return {
    year: Number(year),
    global: r.rating_place,
    country: r.country_place,
    countryName: team.country || "",
    points: Number(r.rating_points || 0).toFixed(3),
    url: `https://ctftime.org/team/${teamId}`,
    updated: today.toISOString().slice(0, 10),
  };
}

export async function syncRanking(env) {
  const teamId = String(env.CTFTIME_TEAM_ID || "414320").replace(/\D/g, "");
  const res = await fetch(`https://ctftime.org/api/v1/teams/${teamId}/`, {
    headers: { "User-Agent": "Mozilla/5.0 (CheongA site sync)", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`CTFtime HTTP ${res.status}`);
  const ranking = toRanking(await res.json(), teamId);
  await env.DB.prepare(
    "INSERT INTO kv (key, value, updated_at, updated_by) VALUES ('ranking', ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'), 'cron') " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by"
  )
    .bind(JSON.stringify(ranking))
    .run();
  return ranking;
}
