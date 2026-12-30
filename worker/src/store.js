export const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEEP_DAYS = 30, HISTORY_DAYS = 90;

export const kst = (now = Date.now()) => new Date(now + 9 * 3600e3);
export const kstDate = (now) => kst(now).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date) + n * 86400e3).toISOString().slice(0, 10);

const dayOut = (d, items) => ({
  date: d.date, ok: !!d.ok, merged: !!d.merged, model: d.model, note: d.note, error: d.error,
  failed: JSON.parse(d.failed), raw: JSON.parse(d.raw), items,
});

export async function saveDay(db, p) {
  const s = (sql, ...args) => db.prepare(sql).bind(...args);
  await db.batch([
    s(`INSERT INTO days (date, ok, merged, notified, model, note, error, failed, raw, message) VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(date) DO UPDATE SET ok=excluded.ok, merged=excluded.merged, notified=excluded.notified, model=excluded.model,
       note=excluded.note, error=excluded.error, failed=excluded.failed, raw=excluded.raw, message=excluded.message`,
      p.date, +p.ok, +p.merged, +p.notified, p.model ?? null, p.note ?? null, p.error ?? null,
      JSON.stringify(p.failed), JSON.stringify(p.raw), p.message ?? null),
    s("DELETE FROM items WHERE date = ?", p.date),
    s("DELETE FROM history WHERE date = ?", p.date),
    ...p.items.map(({ desc = "", ...c }, i) => s(
      "INSERT INTO items (date, pos, url, body, source, text) VALUES (?,?,?,?,?,?)", p.date, i, c.url, JSON.stringify(c), desc,
      [c.title, c.repo, c.result.title_ko, ...c.result.summary].filter(Boolean).join("\n").toLowerCase())),
    ...p.history.map((h) => s("INSERT OR REPLACE INTO history (url, date, stars) VALUES (?,?,?)", h.url, p.date, h.stars ?? null)),
    ...["days", "items", "runs"].map((t) => s(`DELETE FROM ${t} WHERE date < ?`, addDays(p.date, -KEEP_DAYS))),
    s("DELETE FROM history WHERE date < ?", addDays(p.date, -HISTORY_DAYS)),
  ]);
}

/** 수집기가 시작할 때 읽는 것: 소개 이력과 최근 7일 결과 */
export async function loadState(db, date) {
  const [history, days, items, today] = await db.batch([
    db.prepare("SELECT url, date, stars FROM history WHERE date >= ? AND date < ? ORDER BY date").bind(addDays(date, -HISTORY_DAYS), date),
    db.prepare("SELECT date, notified FROM days WHERE ok = 1 AND date >= ? AND date < ? ORDER BY date").bind(addDays(date, -7), date),
    db.prepare("SELECT date, body, source FROM items WHERE date >= ? AND date < ? ORDER BY date, pos").bind(addDays(date, -7), date),
    db.prepare("SELECT date FROM days WHERE date = ?").bind(date),
  ]);
  return {
    done: today.results.length > 0,
    history: history.results,
    days: days.results.map((d) => ({
      date: d.date, notified: !!d.notified,
      items: items.results.filter((i) => i.date === d.date).map((i) => ({ ...JSON.parse(i.body), desc: i.source })),
    })),
  };
}

export async function loadDays(db, from, to) {
  const [days, items, dates] = await db.batch([
    db.prepare("SELECT * FROM days WHERE date BETWEEN ? AND ? ORDER BY date DESC").bind(from, to),
    db.prepare("SELECT date, body FROM items WHERE date BETWEEN ? AND ? ORDER BY date DESC, pos").bind(from, to),
    db.prepare("SELECT date FROM days ORDER BY date DESC"),
  ]);
  return {
    dates: dates.results.map((d) => d.date),
    days: days.results.map((d) => dayOut(d, items.results.filter((i) => i.date === d.date).map((i) => JSON.parse(i.body)))),
  };
}

export async function search(db, q) {
  // D1은 LIKE 패턴이 50바이트로 제한되어 한글에 부족하다. instr은 제한이 없고 %와 _도 글자로 다룬다
  const { results } = await db.prepare("SELECT date, url, body FROM items WHERE instr(text, ?) > 0 ORDER BY date DESC, pos LIMIT 200")
    .bind(q.toLowerCase()).all();
  const seen = new Set();
  return results.filter((r) => !seen.has(r.url) && seen.add(r.url)).slice(0, 50).map((r) => ({ ...JSON.parse(r.body), day: r.date }));
}
