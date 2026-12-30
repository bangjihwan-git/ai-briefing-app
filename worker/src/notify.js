// 등록된 기기에 알림을 보낸다
import { message, send } from "./push.js";

export const vapidKey = (env) => JSON.parse(env.VAPID_PRIVATE_KEY);

export async function pushTo(env, subs, title, body, path) {
  let sent = 0;
  const errors = [];
  for (const sub of subs) {
    try {
      const r = await send(sub, message(title, body, env.APP_URL + path), vapidKey(env), `https://github.com/${env.GH_REPO}`);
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

export async function pushAll(env, title, body, path) {
  const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM subs").all();
  return pushTo(env, results, title, body, path);
}

/** 저장된 하루의 알림을 한 번만 보낸다 */
export async function pushDay(env, date) {
  const day = await env.DB.prepare("SELECT message, pushed_at FROM days WHERE date = ?").bind(date).first();
  if (!day) return { error: "저장된 결과가 없음" };
  if (!day.message || day.pushed_at) return { skipped: true };
  const r = await pushAll(env, "AI 브리핑", day.message, `/?d=${date}`);
  if (r.sent) await env.DB.prepare("UPDATE days SET pushed_at = CURRENT_TIMESTAMP WHERE date = ?").bind(date).run();
  return r;
}
