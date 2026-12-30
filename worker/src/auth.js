// 로그인: 무작위로 만든 긴 LOGIN_KEY 하나를 확인하고 서명한 쿠키를 준다.
// LOGIN_KEY를 바꾸면 모든 기기가 로그아웃된다.
import { b64u, unb64u, utf8 } from "./bytes.js";

const COOKIE = "__Host-session";
const DAYS = 90;

const hmacKey = (env) => {
  if (!env.LOGIN_KEY || env.LOGIN_KEY.length < 32) throw new Error("LOGIN_KEY가 없거나 너무 짧음");
  return crypto.subtle.importKey("raw", utf8(env.LOGIN_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
};

export async function checkKey(env, given) {
  await hmacKey(env); // 키가 없거나 짧으면 오류
  return typeof given === "string" && sameSecret(env.LOGIN_KEY, given.trim());
}

export async function sessionCookie(env, now = Date.now()) {
  const exp = String(now + DAYS * 86400e3);
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), utf8("session:" + exp));
  return `${COOKIE}=${exp}.${b64u(sig)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
}

export async function hasSession(env, request, now = Date.now()) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)__Host-session=(\d+)\.([\w-]+)(?:;|$)/);
  if (!m || Number(m[1]) < now) return false;
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(env), unb64u(m[2]), utf8("session:" + m[1]));
  } catch {
    return false;
  }
}

/** 두 비밀값이 같은지 걸린 시간이 드러나지 않게 비교한다 */
export async function sameSecret(want, given) {
  if (!want || want.length < 32 || !given || given.length > 200) return false;
  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return crypto.subtle.verify("HMAC", key, await crypto.subtle.sign("HMAC", key, utf8(want)), utf8(given));
}
