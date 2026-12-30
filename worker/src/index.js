import { checkKey, hasSession, sessionCookie } from "./auth.js";
import { message, publicKey, send } from "./push.js";

const SUBJECT = "https://github.com/bangjihwan-git/ai-briefing-app";

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

export async function pushAll(env, title, body, navigate) {
  const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM subs").all();
  const jwk = JSON.parse(env.VAPID_PRIVATE_KEY);
  let sent = 0;
  const errors = [];
  for (const sub of results) {
    try {
      const r = await send(sub, message(title, body, navigate), jwk, SUBJECT);
      if (r.status >= 200 && r.status < 300) sent++;
      else errors.push(`${new URL(sub.endpoint).host} ${r.status} ${r.detail}`);
      if (r.status === 404 || r.status === 410) {
        await env.DB.prepare("DELETE FROM subs WHERE endpoint = ?").bind(sub.endpoint).run();
      }
    } catch (e) {
      errors.push(String(e).slice(0, 200));
    }
  }
  if (errors.length) console.error("알림 실패", errors);
  return { sent, errors };
}

async function api(request, env, ctx, url) {
  const route = `${request.method} ${url.pathname}`;
  let body = {};
  if (request.method !== "GET") {
    // 다른 사이트에서 보낸 요청을 막는다
    if (request.headers.get("origin") !== url.origin) return json({ error: "잘못된 요청" }, 403);
    try {
      body = (await request.json()) ?? {};
    } catch {
      return json({ error: "잘못된 형식" }, 400);
    }
  }

  if (route === "POST /api/login") {
    if (!(await checkKey(env, body.key))) return json({ error: "로그인 키가 맞지 않습니다" }, 401);
    return json({ ok: true }, 200, { "set-cookie": await sessionCookie(env) });
  }
  if (!(await hasSession(env, request))) return json({ error: "로그인이 필요합니다" }, 401);

  switch (route) {
    case "GET /api/me":
      // 열 때마다 기간을 늘려 계속 쓰는 기기는 로그아웃되지 않게 한다
      return json({ vapid: publicKey(JSON.parse(env.VAPID_PRIVATE_KEY)) }, 200, { "set-cookie": await sessionCookie(env) });
    case "POST /api/subs": {
      const { endpoint, keys } = body;
      if (!URL.canParse(endpoint) || !endpoint.startsWith("https://") || typeof keys?.p256dh !== "string"
        || typeof keys?.auth !== "string") return json({ error: "구독 정보가 올바르지 않습니다" }, 400);
      await env.DB.prepare("INSERT OR REPLACE INTO subs (endpoint, p256dh, auth) VALUES (?, ?, ?)")
        .bind(endpoint, keys.p256dh, keys.auth).run();
      return json({ ok: true });
    }
    case "POST /api/test-push": {
      // 앱을 닫거나 화면을 잠글 시간을 준다
      ctx.waitUntil((async () => {
        await new Promise((r) => setTimeout(r, 10_000));
        console.log("시험 알림", await pushAll(env, "AI 브리핑 시험", "눌러서 날짜가 표시되는지 확인하세요", `${url.origin}/?d=2026-12-30`));
      })());
      return json({ ok: true });
    }
  }
  return json({ error: "없는 주소" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx, url);
    } catch (e) {
      console.error(e);
      return json({ error: "서버 오류" }, 500);
    }
  },
};
