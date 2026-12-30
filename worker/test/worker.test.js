import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { checkKey, hasSession, sessionCookie } from "../src/auth.js";
import { b64u } from "../src/bytes.js";
import { encrypt, message, publicKey, vapid } from "../src/push.js";

const ece = createRequire(import.meta.url)("http_ece");
const env = { LOGIN_KEY: "k".repeat(43) };
const req = (cookie) => new Request("https://x.test/", { headers: { cookie } });

test("로그인 키는 정확히 같아야 한다", async () => {
  assert.equal(await checkKey(env, env.LOGIN_KEY), true);
  for (const bad of ["", "k", env.LOGIN_KEY + "k", undefined, 1, {}]) assert.equal(await checkKey(env, bad), false);
  await assert.rejects(checkKey({ LOGIN_KEY: "short" }, "short"));
});

test("세션: 정상, 변조, 만료, 키 교체", async () => {
  const now = Date.now();
  const cookie = (await sessionCookie(env, now)).split(";")[0];
  assert.equal(await hasSession(env, req(cookie), now), true);
  assert.equal(await hasSession(env, req("a=1; " + cookie), now), true);
  assert.equal(await hasSession(env, req(""), now), false);
  assert.equal(await hasSession(env, req(cookie), now + 91 * 86400e3), false);
  assert.equal(await hasSession(env, req(cookie.replace(/=\d/, "=9")), now), false);
  assert.equal(await hasSession({ LOGIN_KEY: "z".repeat(43) }, req(cookie), now), false);
});

test("암호화한 알림을 다른 구현(http_ece)으로 풀 수 있다", async () => {
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const text = message("제목", "14건 · 도입 추천 3", "https://x.test/?d=2026-12-30");
  const body = await encrypt({ p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) }, text);
  const plain = ece.decrypt(Buffer.from(body), { version: "aes128gcm", privateKey: ua, authSecret: auth });
  assert.equal(plain.toString(), text);
});

test("VAPID 서명을 node:crypto로 검증할 수 있다", async () => {
  const jwk = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const header = await vapid(jwk, "https://web.push.apple.com/abc", "https://x.test");
  const [, h, p, s, k] = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.ok(claims.exp - Date.now() / 1000 < 86400);
  assert.equal(k, publicKey(jwk));
  assert.equal(Buffer.from(k, "base64url").length, 65);
});
