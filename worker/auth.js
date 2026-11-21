// 팀원 확인: Cloudflare Access 가 붙여 주는 로그인 토큰(JWT)을 다시 검증하고, 역할은 D1 에서 읽는다.
import { createRemoteJWKSet, jwtVerify } from "jose";

const jwksCache = new Map();

function remoteJwks(teamDomain) {
  if (!jwksCache.has(teamDomain)) {
    jwksCache.set(teamDomain, createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`)));
  }
  return jwksCache.get(teamDomain);
}

const isLocalHost = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);

/**
 * Access 토큰을 검증해 이메일을 돌려준다. 검증 실패면 null.
 * jwks 를 넘기면 그것으로 검증한다 (테스트용).
 */
export async function verifyAccessToken(token, env, jwks) {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN || "").trim();
  const aud = (env.ACCESS_AUD || "").trim();
  if (!token || !teamDomain || !aud) return null;
  try {
    const { payload } = await jwtVerify(token, jwks || remoteJwks(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience: aud,
      algorithms: ["RS256"],
    });
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    return email || null;
  } catch {
    return null;
  }
}

/** 요청한 사람의 이메일. 로컬 개발(.dev.vars)에서만 DEV_USER_EMAIL 을 쓴다. */
export async function requestEmail(req, env) {
  if (env.ENVIRONMENT === "development" && env.DEV_USER_EMAIL && isLocalHost(req.url)) {
    return env.DEV_USER_EMAIL.trim().toLowerCase();
  }
  return verifyAccessToken(req.headers.get("cf-access-jwt-assertion"), env);
}

const bootstrapAdmins = (env) =>
  (env.BOOTSTRAP_ADMINS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** 이메일 → { email, name, role }. 팀원 명단에 없으면 null. */
export async function lookupUser(env, email) {
  if (!email) return null;
  const row = await env.DB.prepare("SELECT email, name, role FROM users WHERE email = ?").bind(email).first();
  if (row) return row;
  if (bootstrapAdmins(env).includes(email)) return { email, name: "", role: "admin" };
  return null;
}

export async function currentUser(c) {
  if (c.get("user") !== undefined) return c.get("user");
  const email = await requestEmail(c.req.raw, c.env);
  const user = await lookupUser(c.env, email);
  c.set("user", user);
  c.set("email", email);
  return user;
}
