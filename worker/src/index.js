import { checkKey, hasSession, sameSecret, sessionCookie } from "./auth.js";
import { pushDay, pushTo, vapidKey } from "./notify.js";
import { publicKey } from "./push.js";
import { DATE, TIME, kstDate, loadDays, loadSettings, loadState, markPending, saveDay, search, setPaused, setTime, whyNot } from "./store.js";
import { Timer, timer } from "./timer.js";
import { dispatch } from "./watch.js";

export { Timer };

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

/** 만료가 30일 안으로 다가온 토큰 */
export function expiring(env, now = Date.now()) {
  return Object.entries(JSON.parse(env.EXPIRES || "{}"))
    .map(([name, date]) => ({ name, date, days: Math.ceil((Date.parse(date) - now) / 86400e3) }))
    .filter((t) => t.days <= 30);
}

function badPayload(p) {
  if (!DATE.test(p.date)) return "date";
  if (!Array.isArray(p.items) || p.items.length > 40) return "items";
  if (!p.items.every((c) => typeof c.url === "string" && typeof c.title === "string" && Array.isArray(c.result?.summary))) return "items";
  if (!Array.isArray(p.history) || !Array.isArray(p.raw) || typeof p.failed !== "object") return "형식";
}

// 수집기(GitHub Actions)만 쓰는 주소
async function collectorApi(route, request, env, url, ctx) {
  const given = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!(await sameSecret(env.INGEST_TOKEN, given))) return json({ error: "권한 없음" }, 401);
  if (route === "GET /api/state") {
    const date = url.searchParams.get("date");
    ctx.waitUntil(timer(env, "ensure")); // GitHub 예비 실행도 끊긴 알람을 되살린다
    return DATE.test(date) ? json(await loadState(env.DB, date)) : json({ error: "date" }, 400);
  }
  if (route === "POST /api/dispatch") {
    // 토큰을 새로 등록한 뒤 수집 시각을 기다리지 않고 확인하는 용도
    try {
      return json({ ok: true, expires: await dispatch(env) });
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }
  const body = await request.json().catch(() => null);
  if (route === "POST /api/ingest") {
    const bad = body ? badPayload(body) : "JSON";
    if (bad) return json({ error: `잘못된 형식: ${bad}` }, 400);
    await saveDay(env.DB, body);
    return json({ ok: true });
  }
  // 저장과 나누어 실행당 CPU 10ms 안에서 처리한다
  return DATE.test(body?.date) ? json(await pushDay(env, body.date)) : json({ error: "date" }, 400);
}

async function api(request, env, url, ctx) {
  const route = `${request.method} ${url.pathname}`;
  if (["GET /api/state", "POST /api/ingest", "POST /api/notify", "POST /api/dispatch"].includes(route)) return collectorApi(route, request, env, url, ctx);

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
      ctx.waitUntil(timer(env, "ensure"));
      // 열 때마다 기간을 늘려 계속 쓰는 기기는 로그아웃되지 않게 한다
      return json({ vapid: publicKey(vapidKey(env)), today: kstDate(), ...(await loadSettings(env.DB)), expiring: expiring(env) }, 200, { "set-cookie": await sessionCookie(env) });
    case "GET /api/days": {
      const from = url.searchParams.get("from"), to = url.searchParams.get("to");
      if (!DATE.test(from) || !DATE.test(to)) return json({ error: "날짜가 올바르지 않습니다" }, 400);
      return json(await loadDays(env.DB, from, to));
    }
    case "GET /api/search": {
      const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
      return json({ items: q ? await search(env.DB, q) : [] });
    }
    case "POST /api/pause":
      if (typeof body.paused !== "boolean") return json({ error: "잘못된 형식" }, 400);
      await setPaused(env.DB, body.paused);
      await timer(env, "reset");
      return json({ ok: true });
    case "POST /api/time":
      if (!TIME.test(body.time)) return json({ error: "시각이 올바르지 않습니다" }, 400);
      await setTime(env.DB, body.time);
      return json(await timer(env, "reset"));
    case "POST /api/fetch-day": {
      const { date } = body;
      if (!DATE.test(date)) return json({ error: "날짜가 올바르지 않습니다" }, 400);
      const why = await whyNot(env.DB, date);
      if (why) return json({ error: why }, 409);
      try {
        // 오늘이 실패로 남아 있으면 덮어쓴다
        await dispatch(env, date === kstDate() ? { force: "true" } : { date });
      } catch (e) {
        return json({ error: e.message }, 502);
      }
      await markPending(env.DB, date);
      return json({ ok: true });
    }
    case "POST /api/subs": {
      const { endpoint, keys } = body;
      if (!URL.canParse(endpoint) || !endpoint.startsWith("https://") || typeof keys?.p256dh !== "string"
        || typeof keys?.auth !== "string") return json({ error: "구독 정보가 올바르지 않습니다" }, 400);
      if (body.check && (await env.DB.prepare("SELECT 1 FROM subs WHERE endpoint = ? AND p256dh = ? AND auth = ?")
        .bind(endpoint, keys.p256dh, keys.auth).first())) return json({ ok: true });
      await env.DB.prepare("INSERT OR REPLACE INTO subs (endpoint, p256dh, auth) VALUES (?, ?, ?)")
        .bind(endpoint, keys.p256dh, keys.auth).run();
      const r = await pushTo(env, [{ endpoint, ...keys }], "AI 브리핑", "이 기기에서 알림을 받습니다", "/");
      return r.sent ? json({ ok: true }) : json({ error: "시험 알림을 보내지 못했습니다" }, 502);
    }
    case "DELETE /api/subs":
      await env.DB.prepare("DELETE FROM subs WHERE endpoint = ?").bind(String(body.endpoint)).run();
      return json({ ok: true });
  }
  return json({ error: "없는 주소" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, url, ctx);
    } catch (e) {
      console.error(e);
      return json({ error: "서버 오류" }, 500);
    }
  },
};
