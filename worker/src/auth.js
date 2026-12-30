// 로그인: 무작위로 만든 긴 LOGIN_KEY 하나를 확인하고 서명한 쿠키를 준다.
// LOGIN_KEY를 바꾸면 모든 기기가 로그아웃된다.
import { b64u, unb64u, utf8 } from "./bytes.js";

const COOKIE = "__Host-session";
const DAYS = 90;

const hmacKey = (env) => {
  if (!env.LOGIN_KEY || env.LOGIN_KEY.length < 32) throw new Error("LOGIN_KEY가 없거나 너무 짧음");
  return crypto.subtle.importKey("raw", utf8(env.LOGIN_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
};

// 두 값의 HMAC을 비교해 길이나 앞글자로 걸린 시간이 달라지지 않게 한다
export async function checkKey(env, given) {
  if (typeof given !== "string" || given.length > 200) return false;
  const key = await hmacKey(env);
  const want = await crypto.subtle.sign("HMAC", key, utf8("login:" + env.LOGIN_KEY));
  return crypto.subtle.verify("HMAC", key, want, utf8("login:" + given.trim()));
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
