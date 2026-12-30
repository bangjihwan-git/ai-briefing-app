// 웹 푸시: 내용 암호화(RFC 8291, aes128gcm)와 VAPID 서명(RFC 8292)
import { b64u, concat, unb64u, utf8 } from "./bytes.js";

const P256 = { name: "ECDH", namedCurve: "P-256" };

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export async function encrypt(sub, text) {
  const theirs = unb64u(sub.p256dh);
  const pair = await crypto.subtle.generateKey(P256, false, ["deriveBits"]);
  const ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const peer = await crypto.subtle.importKey("raw", theirs, P256, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256);
  const ikm = await hkdf(unb64u(sub.auth), shared, concat(utf8("WebPush: info\0"), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const iv = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, concat(utf8(text), new Uint8Array([2])));
  return concat(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

export function publicKey(jwk) {
  return b64u(concat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
}

export async function vapid(jwk, endpoint, subject, now = Date.now()) {
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (o) => b64u(utf8(JSON.stringify(o)));
  const body = part({ typ: "JWT", alg: "ES256" }) + "."
    + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject });
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(body));
  return `vapid t=${body}.${b64u(sig)}, k=${publicKey(jwk)}`;
}

// iOS 선언형 푸시 형식. 서비스 워커도 같은 내용을 읽는다.
export function message(title, body, navigate) {
  return JSON.stringify({ web_push: 8030, notification: { title, body, navigate, lang: "ko" } });
}

export async function send(sub, text, jwk, subject) {
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      authorization: await vapid(jwk, sub.endpoint, subject),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "43200",
      urgency: "high",
    },
    body: await encrypt(sub, text),
  });
  return { status: res.status, detail: res.ok ? "" : (await res.text()).slice(0, 200) };
}
