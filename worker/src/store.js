export const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEEP_DAYS = 30, HISTORY_DAYS = 90;
const PENDING = 8 * 60e3; // 이만큼 지나도 결과가 없으면 다시 요청할 수 있게 한다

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
       note=excluded.note, error=excluded.error, failed=excluded.failed, raw=excluded.raw, message=excluded.message,
       pushed_at=CASE WHEN ? THEN NULL ELSE pushed_at END`,
      p.date, +p.ok, +p.merged, +p.notified, p.model ?? null, p.note ?? null, p.error ?? null,
      JSON.stringify(p.failed), JSON.stringify(p.raw), p.message ?? null, +!!p.again),
    s("DELETE FROM requests WHERE date = ?", p.date),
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
    // 지난 날을 다시 만들 때는 그 뒤에 소개한 소식도 겹치지 않게 모두 준다
    db.prepare("SELECT url, date, stars FROM history WHERE date >= ? AND date <> ? ORDER BY date").bind(addDays(date, -HISTORY_DAYS), date),
    db.prepare("SELECT date, notified FROM days WHERE ok = 1 AND date >= ? AND date < ? ORDER BY date").bind(addDays(date, -7), date),
    db.prepare("SELECT date, body, source FROM items WHERE date >= ? AND date < ? ORDER BY date, pos").bind(addDays(date, -7), date),
    db.prepare("SELECT ok FROM days WHERE date = ?").bind(date),
  ]);
  const past = date < kstDate(), { paused, time } = await loadSettings(db);
  return {
    paused,
    early: !past && minutesSince(time) < 0,
    // 지난 날은 실패했던 결과를 새로 만들 수 있다
    done: today.results.some((d) => d.ok || !past),
    history: history.results,
    days: days.results.map((d) => ({
      date: d.date, notified: !!d.notified,
      items: items.results.filter((i) => i.date === d.date).map((i) => ({ ...JSON.parse(i.body), desc: i.source })),
    })),
  };
}

export async function loadDays(db, from, to, now = Date.now()) {
  const [days, items, dates, pending] = await db.batch([
    db.prepare("SELECT * FROM days WHERE date BETWEEN ? AND ? ORDER BY date DESC").bind(from, to),
    db.prepare("SELECT date, body FROM items WHERE date BETWEEN ? AND ? ORDER BY date DESC, pos").bind(from, to),
    db.prepare("SELECT date, ok FROM days ORDER BY date DESC"),
    db.prepare("SELECT date FROM requests WHERE at > ?").bind(now - PENDING),
  ]);
  return {
    dates: dates.results.map((d) => d.date),
    pending: pending.results.map((d) => d.date),
    bad: dates.results.filter((d) => !d.ok).map((d) => d.date),
    days: days.results.map((d) => dayOut(d, items.results.filter((i) => i.date === d.date).map((i) => JSON.parse(i.body)))),
  };
}

/** 30분 단위. 실패를 다시 시도하고 알리는 데 한 시간을 쓰므로 자정을 넘지 않게 23:00까지만 받는다 */
export const TIME = /^(([01]\d|2[0-2]):[03]0|23:00)$/;

export async function loadSettings(db) {
  const { results } = await db.prepare("SELECT name, value FROM settings").all();
  const s = Object.fromEntries(results.map((r) => [r.name, r.value]));
  return { paused: s.paused === "1", time: s.time ?? "09:00" };
}

/** 수집 시각부터 지난 분. 아직 전이면 음수 */
export function minutesSince(time, now = Date.now()) {
  const [h, m] = time.split(":").map(Number), k = kst(now);
  return (k.getUTCHours() - h) * 60 + k.getUTCMinutes() - m;
}

const setting = (db, name, value) => db.prepare("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)").bind(name, value);

export const setPaused = (db, on) => setting(db, "paused", on ? "1" : "0").run();

/** 오늘 이미 시도한 기록을 지워 새 시각에 다시 돌게 한다 */
export const setTime = (db, time) => db.batch([setting(db, "time", time), db.prepare("DELETE FROM runs WHERE date = ?").bind(kstDate())]);

/** 가져오는 중으로 표시한다. 결과가 저장되면 saveDay가 지운다 */
export const markPending = (db, date) =>
  db.prepare("INSERT OR REPLACE INTO requests (date, at) VALUES (?, ?)").bind(date, Date.now()).run();

/** 이 날짜를 지금 가져올 수 없는 이유. 가져올 수 있으면 null */
export async function whyNot(db, date, now = Date.now()) {
  const today = kstDate(now);
  if (date > today || date < addDays(today, -KEEP_DAYS + 1)) return "최근 30일 안의 날짜만 가져올 수 있습니다";
  if ((await db.prepare("SELECT ok FROM days WHERE date = ?").bind(date).first())?.ok) return "이미 브리핑이 있는 날입니다";
  const asked = await db.prepare("SELECT at FROM requests WHERE date = ?").bind(date).first();
  return asked && now - asked.at < PENDING ? "이미 가져오는 중입니다. 1~2분 뒤 다시 확인해 주세요" : null;
}

export async function search(db, q) {
  // D1은 LIKE 패턴이 50바이트로 제한되어 한글에 부족하다. instr은 제한이 없고 %와 _도 글자로 다룬다
  const { results } = await db.prepare("SELECT date, url, body FROM items WHERE instr(text, ?) > 0 ORDER BY date DESC, pos LIMIT 200")
    .bind(q.toLowerCase()).all();
  const seen = new Set();
  return results.filter((r) => !seen.has(r.url) && seen.add(r.url)).slice(0, 50).map((r) => ({ ...JSON.parse(r.body), day: r.date }));
}
