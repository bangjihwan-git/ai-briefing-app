import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker, { expiring } from "../src/index.js";
import { decide } from "../src/watch.js";

// D1과 같은 모양으로 SQLite를 감싼다
function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare: (sql) => stmt(sql), batch: (list) => Promise.all(list.map((s) => s.all())), raw: db };
}

const O = "https://app.test";
const jwk = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
const makeEnv = () => ({
  DB: d1(), LOGIN_KEY: "k".repeat(32), INGEST_TOKEN: "i".repeat(32), VAPID_PRIVATE_KEY: JSON.stringify(jwk),
  APP_URL: O, GH_REPO: "a/b", GH_DISPATCH_TOKEN: "t", ASSETS: { fetch: () => new Response("asset") },
});
const bearer = { authorization: "Bearer " + "i".repeat(32) };
async function call(env, method, path, body, headers = {}) {
  const res = await worker.fetch(new Request(O + path, {
    method, headers: { origin: O, ...headers }, body: body && JSON.stringify(body) }), env);
  return { status: res.status, data: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const login = async (env) => ({ cookie: (await call(env, "POST", "/api/login", { key: env.LOGIN_KEY })).cookie });
const item = (name, extra = {}) => ({ url: `https://github.com/x/${name}`, title: `x/${name}`, repo: `x/${name}`, field: "eco", desc: "원문설명",
  result: { title_ko: `${name} 도구`, summary: ["코드를 100%_검사한다"], verdict: "도입 추천", reason: "r", practical_use: "" }, ...extra });
const day = (date, items, extra = {}) => ({ date, ok: true, merged: false, notified: true, model: "m", failed: {}, raw: [], items,
  history: items.map((c) => ({ url: c.url, stars: 5 })), message: "1건", ...extra });
function phone(env) {
  const ua = crypto.createECDH("prime256v1");
  env.DB.raw.prepare("INSERT INTO subs (endpoint, p256dh, auth) VALUES (?,?,?)")
    .run("https://push.test/1", ua.generateKeys("base64url"), crypto.randomBytes(16).toString("base64url"));
}
function mockFetch(t, handler) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url: String(url), init }); return handler(String(url)); });
  return calls;
}

test("권한: 브라우저와 수집기의 주소가 서로 나뉜다", async () => {
  const env = makeEnv(), user = await login(env);
  for (const p of ["/api/me", "/api/days?from=2026-12-01&to=2026-12-31", "/api/search?q=a"]) {
    assert.equal((await call(env, "GET", p)).status, 401);
    assert.equal((await call(env, "GET", p, null, bearer)).status, 401);
    assert.equal((await call(env, "GET", p, null, user)).status, 200);
  }
  for (const [m, p] of [["GET", "/api/state?date=2026-12-30"], ["POST", "/api/ingest"], ["POST", "/api/notify"], ["POST", "/api/dispatch"]]) {
    assert.equal((await call(env, m, p, m === "POST" ? {} : null, user)).status, 401);
    assert.equal((await call(env, m, p, m === "POST" ? {} : null, { authorization: "Bearer x" })).status, 401);
  }
  assert.equal((await call({ ...env, INGEST_TOKEN: undefined }, "GET", "/api/state?date=2026-12-30", null, { authorization: "Bearer undefined" })).status, 401);
  assert.equal((await call(env, "POST", "/api/subs", {}, { ...user, origin: "https://evil.test" })).status, 403);
});

test("저장, 덮어쓰기, 보관 기간", async () => {
  const env = makeEnv(), user = await login(env);
  const put = (p) => call(env, "POST", "/api/ingest", p, bearer);
  assert.equal((await put(day("2026-11-29", [item("old")]))).status, 200);
  await put(day("2026-11-30", [item("edge")]));
  await put(day("2026-10-01", [item("hist")]));
  await put(day("2026-12-30", [item("a"), item("b")]));
  await put(day("2026-12-30", [item("c")]));
  const r = (await call(env, "GET", "/api/days?from=2026-01-01&to=2026-12-31", null, user)).data;
  assert.deepEqual(r.dates, ["2026-12-30", "2026-11-30"]);
  assert.deepEqual(r.days[0].items.map((c) => c.repo), ["x/c"]);
  assert.equal(r.days[0].items[0].desc, undefined);
  const s = (await call(env, "GET", "/api/state?date=2026-12-31", null, bearer)).data;
  assert.deepEqual(s.history.map((h) => h.url.split("/").pop()), ["old", "edge", "c"]); // 90일 지난 hist는 삭제
  assert.equal(s.days[0].items[0].desc, "원문설명");
  assert.equal(s.done, false);
  assert.equal((await call(env, "GET", "/api/state?date=2026-12-30", null, bearer)).data.done, true);
  assert.equal((await put({ date: "x" })).status, 400);
  assert.equal((await put(day("2026-12-30", [{ url: "u" }]))).status, 400);
});

test("검색: 대소문자, 한글, 특수문자, 최신 것 하나만", async () => {
  const env = makeEnv(), user = await login(env);
  await call(env, "POST", "/api/ingest", day("2026-12-28", [item("Foo")]), bearer);
  await call(env, "POST", "/api/ingest", day("2026-12-30", [item("Foo"), item("bar")]), bearer);
  const find = async (q) => (await call(env, "GET", "/api/search?q=" + encodeURIComponent(q), null, user)).data.items;
  assert.deepEqual((await find("fOO")).map((c) => [c.repo, c.day]), [["x/Foo", "2026-12-30"]]);
  assert.equal((await find("도구")).length, 2);
  assert.equal((await find("0%_")).length, 2);
  assert.equal((await find("%")).length, 2);
  assert.equal((await find("a%r")).length, 0);
  assert.equal((await find("가".repeat(40))).length, 0);
  assert.equal((await find(" ")).length, 0);
});

test("알림은 하루 한 번, 실패하면 다시 보낼 수 있다", async (t) => {
  const env = makeEnv();
  await call(env, "POST", "/api/ingest", day("2026-12-30", [item("a")]), bearer);
  const notify = async () => (await call(env, "POST", "/api/notify", { date: "2026-12-30" }, bearer)).data;
  assert.equal((await notify()).sent, 0); // 구독 없음
  phone(env);
  let status = 500;
  const calls = mockFetch(t, () => new Response(null, { status }));
  assert.equal((await notify()).sent, 0);
  status = 201;
  assert.equal((await notify()).sent, 1);
  await call(env, "POST", "/api/ingest", day("2026-12-30", [item("b")]), bearer);
  assert.equal((await notify()).skipped, true);
  assert.equal(calls.length, 2);
  await call(env, "POST", "/api/ingest", day("2026-12-27", [], { message: null }), bearer);
  assert.equal((await call(env, "POST", "/api/notify", { date: "2026-12-27" }, bearer)).data.skipped, true);
});

test("끊긴 구독은 지운다", async (t) => {
  const env = makeEnv();
  phone(env);
  mockFetch(t, () => new Response(null, { status: 410 }));
  await call(env, "POST", "/api/ingest", day("2026-12-30", []), bearer);
  await call(env, "POST", "/api/notify", { date: "2026-12-30" }, bearer);
  assert.equal(env.DB.raw.prepare("SELECT count(*) n FROM subs").get().n, 0);
});

test("구독 확인: 등록된 기기는 조용히, 지워진 기기는 다시 등록", async (t) => {
  const env = makeEnv(), user = await login(env);
  let status = 201;
  const calls = mockFetch(t, () => new Response(null, { status }));
  const keys = { p256dh: crypto.createECDH("prime256v1").generateKeys("base64url"), auth: crypto.randomBytes(16).toString("base64url") };
  const post = () => call(env, "POST", "/api/subs", { endpoint: "https://push.test/9", keys, check: true }, user);
  assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 200);
  assert.equal(calls.length, 1);
  env.DB.raw.exec("DELETE FROM subs");
  status = 410;
  assert.equal((await post()).status, 502);
  assert.equal(env.DB.raw.prepare("SELECT count(*) n FROM subs").get().n, 0);
  const off = await call(env, "DELETE", "/api/subs", { endpoint: "https://push.test/9" }, user);
  assert.equal(off.status, 200);
});

test("감시: 할 일 결정", () => {
  assert.deepEqual(decide(0, null, null), ["dispatch"]);
  assert.deepEqual(decide(5, { attempts: 1 }, null), []);
  assert.deepEqual(decide(15, { attempts: 1 }, null), ["dispatch"]);
  assert.deepEqual(decide(20, { attempts: 2 }, null), []);
  assert.deepEqual(decide(25, { attempts: 2 }, null), ["alert"]);
  assert.deepEqual(decide(30, { attempts: 2, alerted_at: "x" }, null), []);
  assert.deepEqual(decide(25, { attempts: 0 }, null), ["dispatch", "alert"]);
  assert.deepEqual(decide(5, { attempts: 1 }, { message: "m", pushed_at: null }), ["push"]);
  assert.deepEqual(decide(25, { attempts: 1 }, { message: null }), []);
});

test("감시: 09시부터 결과가 없을 때의 전체 흐름", async (t) => {
  const env = makeEnv();
  phone(env);
  const calls = mockFetch(t, () => new Response(null, { status: 204 }));
  for (let m = 0; m < 60; m += 5) await worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 31, 0, m) }, env);
  assert.deepEqual(calls.map((c) => new URL(c.url).host), ["api.github.com", "api.github.com", "push.test"]);
});

test("감시: GitHub 토큰이 만료되면 계속 재시도하고 한 번 알린다", async (t) => {
  const env = makeEnv();
  phone(env);
  const calls = mockFetch(t, (u) => new Response(null, { status: u.includes("github") ? 401 : 201 }));
  for (let m = 0; m < 60; m += 5) await worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 31, 0, m) }, env);
  assert.equal(calls.filter((c) => c.url.includes("push.test")).length, 1);
  assert.equal(calls.filter((c) => c.url.includes("github")).length, 12);
  assert.match(env.DB.raw.prepare("SELECT error FROM runs").get().error, /401/);
});

test("멈추면 실행도 실패 알림도 없고, 다시 켜면 돈다", async (t) => {
  const env = makeEnv(), user = await login(env);
  phone(env);
  const calls = mockFetch(t, () => new Response(null, { status: 204 }));
  const at = (m) => worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 31, 0, m) }, env);
  assert.equal((await call(env, "POST", "/api/pause", { paused: "x" }, user)).status, 400);
  assert.equal((await call(env, "POST", "/api/pause", { paused: true })).status, 401);
  await call(env, "POST", "/api/pause", { paused: true }, user);
  assert.equal((await call(env, "GET", "/api/me", null, user)).data.paused, true);
  assert.equal((await call(env, "GET", "/api/state?date=2026-12-31", null, bearer)).data.paused, true);
  await at(0); await at(30);
  assert.equal(calls.length, 0);
  await call(env, "POST", "/api/pause", { paused: false }, user);
  await at(35);
  assert.equal(calls[0].url.includes("github"), true);
});

test("놓친 날 가져오기: 가능한 날만, 한 번만", async (t) => {
  const env = makeEnv(), user = await login(env);
  const ago = (n) => new Date(Date.now() + 9 * 3600e3 - n * 86400e3).toISOString().slice(0, 10);
  let status = 204;
  const calls = mockFetch(t, () => new Response(null, { status }));
  const ask = async (date) => (await call(env, "POST", "/api/fetch-day", { date }, user)).status;
  await call(env, "POST", "/api/ingest", day(ago(3), [item("a")]), bearer);
  await call(env, "POST", "/api/ingest", day(ago(4), [], { ok: false }), bearer);
  assert.deepEqual([await ask(ago(3)), await ask(ago(-1)), await ask(ago(30)), await ask("x")], [409, 409, 409, 400]);
  assert.equal(calls.length, 0);
  assert.deepEqual([await ask(ago(2)), await ask(ago(2)), await ask(ago(4)), await ask(ago(0))], [200, 409, 200, 200]);
  assert.deepEqual(calls.map((c) => JSON.parse(c.init.body).inputs), [{ date: ago(2) }, { date: ago(4) }, { force: "true" }]);
  status = 401;
  assert.equal(await ask(ago(5)), 502);
  status = 204;
  assert.equal(await ask(ago(5)), 200); // 요청이 실패하면 바로 다시 누를 수 있다
  // 실패했던 지난 날은 다시 만들 수 있고, 뒤에 소개한 소식도 이력으로 준다
  const s = (await call(env, "GET", `/api/state?date=${ago(4)}`, null, bearer)).data;
  assert.equal(s.done, false);
  assert.equal(s.history.length, 1);
});

test("다시 만든 날은 알림을 다시 보낸다", async (t) => {
  const env = makeEnv();
  phone(env);
  const calls = mockFetch(t, () => new Response(null, { status: 201 }));
  for (const again of [false, false, true]) {
    await call(env, "POST", "/api/ingest", day("2026-12-20", [], { again }), bearer);
    await call(env, "POST", "/api/notify", { date: "2026-12-20" }, bearer);
  }
  assert.equal(calls.length, 2);
});

test("만료 안내는 30일 전부터", () => {
  const env = { EXPIRES: '{"A":"2027-12-30"}' };
  assert.equal(expiring(env, Date.parse("2027-11-29")).length, 0);
  assert.equal(expiring(env, Date.parse("2027-12-01"))[0].days, 29);
  assert.deepEqual(expiring({}), []);
});
