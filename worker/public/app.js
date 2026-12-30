const FIELDS = { eco: "생태계", agent: "에이전트 동향", paper: "논문" };
const VERDICTS = ["도입 추천", "지켜보기", "넘기기"];
const $ = (id) => document.getElementById(id);

// ---------- 도구 ----------

/** 외부 글자는 모두 텍스트 노드로 넣는다 */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
  return e;
}

/** 짝이 맞는 백틱만 코드로 표시한다 */
function rich(s) {
  const parts = String(s ?? "").split("`");
  if (parts.length % 2 === 0) return [parts.join(" ")];
  return parts.map((p, i) => (i % 2 ? el("code", {}, p) : p));
}

const out = (url, ...kids) =>
  /^https?:\/\//.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, ...kids) : el("span", {}, ...kids);

async function call(path, method = "GET", body) {
  const res = await fetch(path, method === "GET" ? {} : {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `오류 ${res.status}`), { status: res.status });
  return data;
}

const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const weekday = (d) => new Date(d).getUTCDay();
const monday = (d) => addDays(d, -((weekday(d) + 6) % 7));
const short = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8)}일`;
const long = (d) => `${short(d)} ${"일월화수목금토"[weekday(d)]}요일`;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));

// ---------- 항목 ----------

function badges(c, day) {
  const list = [];
  if (c.stars) {
    const age = c.created ? Math.round((Date.parse(day) - Date.parse(c.created)) / 86400e3) : 99;
    list.push(`★ ${c.stars.toLocaleString()}` + (c.growth ? ` (${c.growth})` : age <= 30 ? ` (생성 ${age}일)` : ""));
  }
  if (c.upvotes) list.push(`추천 ${c.upvotes}`);
  if (c.hn_points) list.push(`Hacker News ${c.hn_points}점`);
  if (c.date) list.push(short(c.date));
  if (c.installed) list.push("설치됨");
  if (c.again) list.push(c.again);
  return list.length ? el("p", { class: "meta" }, list.map((t) => el("span", {}, t))) : null;
}

function article(c, day, showDay) {
  const r = c.result;
  const host = URL.canParse(c.url) ? new URL(c.url).host.replace(/^www\./, "") : "";
  const paper = c.field === "paper";
  return el("article", { class: `v${VERDICTS.indexOf(r.verdict)}` },
    el("div", { class: "verdict" }, r.verdict),
    el("div", { class: "body" },
      el("h2", {}, out(c.url, ...rich(r.title_ko))),
      badges(c, day),
      paper
        ? [el("p", { class: "meta" }, `원제: ${c.title}`), el("ol", {}, r.summary.map((s) => el("li", {}, ...rich(s)))),
          r.practical_use && el("p", { class: "text" }, "실무 활용: ", ...rich(r.practical_use))]
        : el("p", { class: "text" }, ...rich(r.summary.join(" "))),
      el("p", { class: "why" }, ...rich(r.reason)),
      el("p", { class: "meta src" },
        el("span", {}, "출처: ", out(c.url, c.repo ? `${host}/${c.repo}` : host)),
        c.via && el("span", {}, `발견: ${c.via}`),
        showDay && el("a", { href: `/?d=${day}` }, `${short(day)} 브리핑`))));
}

/** 분야 탭과 판단 거르기가 있는 목록. 항목은 day 값을 가진다 */
function browser(items, { raw = [], showDay = false, empty = "새로 소개할 소식이 없습니다" } = {}) {
  const has = (f) => items.some((c) => c.field === f) || raw.some((c) => c.field === f);
  let field = Object.keys(FIELDS).find(has) || "eco", verdict = null;
  const box = el("div");
  const draw = () => {
    const mine = items.filter((c) => c.field === field);
    const count = (v) => mine.filter((c) => c.result.verdict === v).length;
    const press = (label, n, on, set, cls) => el("button", {
      type: "button", class: cls, "aria-pressed": String(on), onclick: () => { set(); draw(); },
    }, label, n !== null && el("b", { class: "n" }, String(n)));
    const links = raw.filter((c) => c.field === field);
    const shown = mine.filter((c) => !verdict || c.result.verdict === verdict);
    const focus = document.activeElement?.closest?.(".tabs,.filter")?.className;
    const text = document.activeElement?.firstChild?.textContent;
    box.replaceChildren(
      el("div", { class: "tabs", role: "group", "aria-label": "분야" }, Object.entries(FIELDS).map(([f, name]) =>
        press(name, items.length ? items.filter((c) => c.field === f).length : null, f === field, () => { field = f; verdict = null; }))),
      VERDICTS.filter(count).length > 1 ? el("div", { class: "filter", role: "group", "aria-label": "판단" },
        press("전체", mine.length, !verdict, () => { verdict = null; }),
        VERDICTS.map((v, i) => count(v) > 0 && press(v, count(v), verdict === v, () => { verdict = v; }, `t${i}`))) : "",
      el("div", { class: "list" },
        links.length ? el("ul", { class: "raw" }, links.map((c) => el("li", {}, out(c.url, c.title))))
          : shown.length ? shown.map((c) => article(c, c.day, showDay)) : el("p", { class: "empty" }, empty)));
    if (focus) [...box.querySelectorAll(`.${focus} button`)].find((b) => b.firstChild.textContent === text)?.focus();
  };
  draw();
  return box;
}

// ---------- 화면 ----------

let me;

function step(prev, next, unit) {
  const one = (href, sign, label) => (href ? el("a", { href, "aria-label": label }, sign) : el("span", { "aria-hidden": "true" }, sign));
  return el("div", { class: "step" }, one(prev, "‹", `이전 ${unit}`), one(next, "›", `다음 ${unit}`));
}

const head = (title, lead, nav) => [el("div", { class: "head" }, el("h1", {}, title), nav), lead && el("p", { class: "lead" }, lead)];
const warn = (...kids) => el("div", { class: "note warn" }, ...kids);

async function dayView(asked) {
  const date = asked || me.today;
  const { dates, days: [day] } = await call(`/api/days?from=${date}&to=${date}`);
  const prev = dates.find((d) => d < date), next = dates.findLast((d) => d > date);
  const nav = step(prev && `/?d=${prev}`, next && `/?d=${next}`, "날짜");
  if (!day) {
    return [head(long(date), null, nav), el("div", { class: "list" }, el("p", { class: "empty" },
      date === me.today ? "아직 정리 전입니다. 매일 오전 9시에 정리합니다. " : "이 날짜의 브리핑이 없습니다. ",
      prev && el("a", { href: `/?d=${prev}` }, `${short(prev)} 브리핑 보기`)))];
  }
  const failed = Object.keys(day.failed);
  return [
    head(long(date), [day.merged && "주말 소식 포함", day.model && `정리: ${day.model}`].filter(Boolean).join(" · "), nav),
    day.error && warn("요약에 실패해 제목과 링크만 담았습니다. ", day.error),
    day.note && el("div", { class: "note" }, `예비 모델이 정리했습니다. ${day.note}`),
    failed.length > 0 && warn(`수집 실패: ${failed.join(", ")}`),
    browser(day.items.map((c) => ({ ...c, day: date })), { raw: day.raw }),
  ];
}

async function weekView(asked) {
  const from = monday(asked || me.today), to = addDays(from, 6);
  const { dates, days } = await call(`/api/days?from=${from}&to=${to}`);
  // 최신 날짜부터 오므로 같은 소식은 처음 것만 남긴다
  const seen = new Set();
  const items = days.flatMap((d) => d.items.map((c) => ({ ...c, day: d.date }))).filter((c) => !seen.has(c.url) && seen.add(c.url));
  items.sort((a, b) => VERDICTS.indexOf(a.result.verdict) - VERDICTS.indexOf(b.result.verdict));
  const bad = days.filter((d) => !d.ok).map((d) => short(d.date)).reverse();
  return [
    head(`${short(from)} ~ ${short(to)}`, `${days.length}일치 ${items.length}건`,
      step(dates.some((d) => d < from) && `/?w=${addDays(from, -7)}`, dates.some((d) => d > to) && `/?w=${addDays(from, 7)}`, "주")),
    bad.length > 0 && warn(`정리에 실패한 날: ${bad.join(", ")}`),
    browser(items, { showDay: true, empty: "이 주에는 소식이 없습니다" }),
  ];
}

function searchView(q) {
  const result = el("div", { "aria-live": "polite" });
  const input = el("input", { type: "search", value: q, placeholder: "도구 이름이나 단어", "aria-label": "검색어", enterkeyhint: "search", autocapitalize: "off" });
  let turn = 0, timer;
  const run = async () => {
    const mine = ++turn, word = input.value.trim();
    history.replaceState(null, "", `/?q=${encodeURIComponent(word)}`);
    if (!word) return result.replaceChildren(el("p", { class: "lead" }, "최근 30일 브리핑에서 찾습니다."));
    try {
      const { items } = await call(`/api/search?q=${encodeURIComponent(word)}`);
      if (mine !== turn) return;
      result.replaceChildren(el("p", { class: "lead" }, items.length ? `${items.length}건` : "찾은 소식이 없습니다."),
        items.length ? el("div", { class: "list" }, items.map((c) => article(c, c.day, true))) : "");
    } catch (e) {
      if (mine === turn) result.replaceChildren(warn(e.message));
    }
  };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  const form = el("form", { class: "find", role: "search", onsubmit: (e) => { e.preventDefault(); clearTimeout(timer); run(); input.blur(); } }, input);
  run();
  if (!q) setTimeout(() => input.focus());
  return [head("검색"), form, result];
}

// ---------- 알림 ----------

const pushable = () => "PushManager" in window && "serviceWorker" in navigator && "Notification" in window;
const subscription = async () => pushable() && (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription());

/** 이 기기를 등록한다. check면 이미 등록된 기기에는 시험 알림을 보내지 않는다 */
async function register(check) {
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscribe = () => pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: me.vapid });
  const sub = await subscribe();
  try {
    await call("/api/subs", "POST", { ...sub.toJSON(), check });
  } catch (e) {
    if (e.status !== 502) throw e;
    // 브라우저가 이미 해지된 구독을 돌려준 경우 새로 만든다
    await sub.unsubscribe();
    await call("/api/subs", "POST", (await subscribe()).toJSON());
  }
}

async function turnOn() {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("휴대폰 설정에서 이 앱의 알림을 허용한 뒤 다시 눌러 주세요");
  await register(false);
  localStorage.removeItem("no-push");
}

/** 켜 둔 기기의 구독이 끊겼으면 앱을 열 때 되살린다 */
let checked = false;
async function keepAlive() {
  if (checked || Notification.permission !== "granted" || localStorage.getItem("no-push")) return;
  checked = true;
  await register(true).catch((e) => console.warn("구독 확인 실패", e));
}

async function turnOff() {
  const sub = await subscription();
  if (sub) {
    await call("/api/subs", "DELETE", { endpoint: sub.endpoint });
    await sub.unsubscribe();
  }
  localStorage.setItem("no-push", "1");
}

const button = (label, work, cls) => {
  const b = el("button", { type: "button", class: cls, onclick: async () => {
    b.disabled = true;
    try {
      await work();
      await show();
    } catch (e) {
      b.disabled = false;
      b.closest(".note,.foot").append(el("p", { role: "alert" }, e.message));
    }
  } }, label);
  return b;
};

/** 위쪽 안내와 아래쪽 알림 설정 */
async function notices() {
  const top = me.expiring.map((t) => warn(t.days > 0 ? `${t.name}이 ${t.days}일 뒤(${t.date}) 만료됩니다. 새로 등록해 주세요.` : `${t.name}이 만료되었습니다. 새로 등록해 주세요.`));
  if (!pushable()) return { top, foot: "" };
  await keepAlive();
  const on = Notification.permission === "granted" && (await subscription());
  if (on) return { top, foot: el("p", { class: "foot" }, "이 기기에서 알림을 받습니다. ", button("끄기", turnOff)) };
  if (localStorage.getItem("no-push")) return { top, foot: el("p", { class: "foot" }, "이 기기에서는 알림을 받지 않습니다. ", button("켜기", turnOn)) };
  top.push(el("div", { class: "note" }, "이 기기의 알림이 꺼져 있습니다.",
    el("div", { class: "row" }, button("알림 켜기", turnOn, "main"), button("받지 않기", turnOff))));
  return { top, foot: "" };
}

// ---------- 시작 ----------

let turn = 0;

async function show() {
  const mine = ++turn;
  const p = new URLSearchParams(location.search);
  const view = p.has("q") ? "search" : p.has("w") ? "week" : "today";
  for (const a of $("bar").children) a.toggleAttribute("aria-current", a.dataset.view === view);
  let page, extra = { top: [], foot: "" };
  try {
    me = await call("/api/me");
    const pick = (k) => (isDate(p.get(k)) ? p.get(k) : null);
    page = view === "search" ? searchView(p.get("q")) : view === "week" ? await weekView(pick("w")) : await dayView(pick("d"));
    if (view !== "search") extra = await notices();
  } catch (e) {
    if (e.status === 401) {
      $("app").hidden = true;
      $("login").hidden = false;
      return;
    }
    page = [warn(e.status ? e.message : "연결하지 못했습니다. 인터넷 연결을 확인해 주세요."),
      el("p", { class: "foot" }, el("button", { type: "button", onclick: show }, "다시 시도"))];
  }
  if (mine !== turn) return;
  $("login").hidden = true;
  $("app").hidden = false;
  $("view").replaceChildren(...[...extra.top, ...page.flat(), extra.foot].filter(Boolean));
}

function go(href) {
  history.pushState(null, "", href);
  scrollTo(0, 0);
  show().then(() => { if (document.activeElement === document.body) $("view").focus({ preventScroll: true }); });
}

document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a");
  if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || a.origin !== location.origin) return;
  e.preventDefault();
  go(a.href);
});
addEventListener("popstate", show);
// 앱을 켜 둔 채 날이 바뀌었으면 다시 읽는다
let left = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) left = Date.now();
  else if (Date.now() - left > 10 * 60e3 && !new URLSearchParams(location.search).has("q")) show();
});

$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const b = e.target.querySelector("button");
  b.disabled = true;
  $("login-error").textContent = "";
  try {
    await call("/api/login", "POST", { key: $("key").value });
    $("key").value = "";
    await show();
  } catch (err) {
    $("login-error").textContent = err.message;
  }
  b.disabled = false;
});

show();
