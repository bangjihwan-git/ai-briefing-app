// 09시대에 5분마다 깨어나 실행을 요청하고, 결과가 없으면 알린다
import { isPaused, kst, kstDate } from "./store.js";

/** 지금 할 일을 정한다. minute은 09:00부터 지난 분 */
export function decide(minute, run, day) {
  if (day) return day.message && !day.pushed_at ? ["push"] : [];
  const todo = [];
  const attempts = run?.attempts ?? 0;
  if (attempts === 0 || (minute >= 15 && attempts < 2)) todo.push("dispatch");
  if (minute >= 25 && !run?.alerted_at) todo.push("alert");
  return todo;
}

/** GitHub에 실행을 요청하고 토큰 만료일을 돌려준다 */
export async function dispatch(env, inputs = {}) {
  if (!env.GH_DISPATCH_TOKEN) throw new Error("GitHub 토큰이 등록되지 않음");
  const res = await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/briefing.yml/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, accept: "application/vnd.github+json",
      "user-agent": "ai-briefing-worker", "content-type": "application/json",
    },
    body: JSON.stringify({ ref: "main", inputs }),
  });
  if (!res.ok) throw new Error(`GitHub 실행 요청 실패 (${res.status})`);
  return res.headers.get("github-authentication-token-expiration");
}

export async function watch(env, now, { pushDay, pushAll }) {
  if (await isPaused(env.DB)) return;
  const date = kstDate(now);
  const minute = (kst(now).getUTCHours() - 9) * 60 + kst(now).getUTCMinutes();
  const [runs, days] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM runs WHERE date = ?").bind(date),
    env.DB.prepare("SELECT message, pushed_at FROM days WHERE date = ?").bind(date),
  ]);
  let error = runs.results[0]?.error;
  for (const act of decide(minute, runs.results[0], days.results[0])) {
    console.log("감시", date, minute, act);
    if (act === "push") await pushDay(env, date);
    if (act === "dispatch") {
      try {
        await dispatch(env);
        error = null;
      } catch (e) {
        error = e.message;
        console.error(error);
      }
      // 요청 자체가 실패하면 횟수를 늘리지 않아 5분 뒤 다시 시도한다
      await env.DB.prepare("INSERT INTO runs (date, attempts, error) VALUES (?, ?, ?) ON CONFLICT(date) DO UPDATE SET attempts = attempts + excluded.attempts, error = excluded.error")
        .bind(date, error ? 0 : 1, error).run();
    }
    if (act === "alert") {
      const r = await pushAll(env, "AI 브리핑 실패", error || "실행은 요청했지만 결과가 오지 않았습니다", `/?d=${date}`);
      if (r.sent) await env.DB.prepare("UPDATE runs SET alerted_at = CURRENT_TIMESTAMP WHERE date = ?").bind(date).run();
    }
  }
}
