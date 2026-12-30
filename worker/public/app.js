const FIELDS = { eco: "도구", agent: "소식", paper: "논문" };
const VERDICTS = ["도입 추천", "지켜보기", "넘기기"];
const DAYS = "일월화수목금토";
// 요일 이름의 뜻(해, 달, 불, 물, 나무, 쇠, 흙)에서 딴 색
const COLORS = ["#c4122f", "#2b3478", "#cc3a0c", "#0064bd", "#1c7540", "#f2b705", "#85562a"];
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
  return parts.map((p, i) => (i % 2 ? el("code", { translate: "no" }, p) : p));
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
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));

// ---------- 항목 ----------

function badges(c, day) {
  const list = [];
  if (c.stars) {
    const age = c.created ? Math.round((Date.parse(day) - Date.parse(c.created)) / 86400e3) : 99;
    list.push(`★ ${c.stars.toLocaleString()}` + (c.growth ? ` (${c.growth})` : age <= 30 ? ` (생긴 지 ${age}일)` : ""));
  }
  if (c.upvotes) list.push(`추천 ${c.upvotes}`);
  if (c.hn_points) list.push(`Hacker News ${c.hn_points}점`);
  if (c.date) list.push(short(c.date));
  if (c.installed) list.push("설치됨");
  if (c.again) list.push(c.again);
  return list;
}

const chip = (day) => el("span", { class: `chip d${weekday(day)}`, title: short(day) }, DAYS[weekday(day)]);

/** 제목과 이유만 보이고, 누르면 요약과 출처가 열린다 */
function row(c, { open = false, showDay = false, tag = false } = {}) {
  const r = c.result, host = URL.canParse(c.url) ? new URL(c.url).host.replace(/^www\./, "") : "";
  return el("details", { class: "item", open },
    el("summary", {},
      showDay && chip(c.day),
      el("span", { class: "text" },
        el("span", { class: "title" }, ...rich(r.title_ko)),
        el("span", { class: "why" }, ...rich(r.reason)))),
    el("div", { class: "more" },
      c.field === "paper"
        ? [el("ol", {}, r.summary.map((s) => el("li", {}, ...rich(s)))),
          r.practical_use && el("p", {}, "쓸모: ", ...rich(r.practical_use)),
          el("p", { class: "meta" }, `원제: ${c.title}`)]
        : el("p", {}, ...rich(r.summary.join(" "))),
      el("p", { class: "meta" }, [tag && FIELDS[c.field], ...badges(c, c.day), c.via && `${c.via}에서 발견`].filter(Boolean).map((t) => el("span", {}, t))),
      el("p", { class: "links" }, out(c.url, `${c.field === "paper" ? "논문" : "원문"} 보기`), el("span", { class: "host", translate: "no" }, c.repo ? `${host}/${c.repo}` : host),
        showDay && el("a", { href: `/?d=${c.day}` }, `${short(c.day)} 브리핑`))));
}

function group(name, items, options, folded) {
  if (!items.length) return null;
  const rows = items.map((c) => row(c, options));
  const label = [name, el("b", {}, String(items.length))];
  return folded ? el("details", { class: "group" }, el("summary", { class: "gname" }, el("h2", {}, ...label)), ...rows)
    : el("section", { class: "group" }, el("h2", { class: "gname" }, ...label), ...rows);
}

/** 분야 탭과 판단별 묶음. 항목은 day 값을 가진다 */
function browser(items, { raw = [], showDay = false, empty = "새로 소개할 소식이 없습니다" } = {}) {
  // 고른 탭은 주소에 두어 날짜를 옮기거나 뒤로 가도 유지한다
  const asked = new URLSearchParams(location.search).get("t");
  let tab = asked in FIELDS ? asked : "all";
  const box = el("div");
  const draw = () => {
    const inTab = (c) => tab === "all" || c.field === tab;
    const mine = items.filter(inTab), links = raw.filter(inTab);
    const by = (v, paper) => mine.filter((c) => c.result.verdict === v && (paper === undefined || (c.field === "paper") === paper));
    const opt = { showDay, tag: tab === "all" };
    const groups = links.length ? [el("ul", { class: "raw" }, links.map((c) => el("li", {}, out(c.url, c.title))))]
      : tab === "all" ? [
        group("도입 추천", by("도입 추천", false), { ...opt, open: !showDay }),
        group("지켜보기", by("지켜보기", false), opt),
        group("논문", mine.filter((c) => c.field === "paper"), opt),
        group("넘기기", by("넘기기", false), opt, true)]
        : VERDICTS.map((v, i) => group(v, by(v), { ...opt, open: i === 0 && !showDay }, i === 2));
    const had = document.activeElement?.closest?.(".tabs");
    box.replaceChildren(
      el("div", { class: "tabs", role: "group", "aria-label": "분야" }, Object.entries({ all: "전체", ...FIELDS }).map(([f, name]) =>
        el("button", { type: "button", "aria-pressed": String(f === tab), onclick: () => pick(f) }, name,
          items.length > 0 && el("b", {}, String(f === "all" ? items.length : items.filter((c) => c.field === f).length))))),
      ...(groups.some(Boolean) ? groups.filter(Boolean) : [el("p", { class: "empty" }, empty)]));
    if (had) box.querySelector(".tabs [aria-pressed=true]").focus();
  };
  const pick = (f) => {
    tab = f;
    const url = new URL(location.href);
    if (f === "all") url.searchParams.delete("t");
    else url.searchParams.set("t", f);
    history.replaceState(null, "", url);
    draw();
    // 목록 중간에서 탭을 바꾸면 새 목록의 처음부터 보여준다
    if (box.getBoundingClientRect().top < 0) scrollTo(0, box.getBoundingClientRect().top + scrollY);
  };
  draw();
  return box;
}

// ---------- 화면 ----------

let me;

const warn = (...kids) => el("div", { class: "note warn" }, ...kids);
const paint = (color) => { document.querySelector("meta[name=theme-color]").content = color; };

/** 한 주 달력. 오늘까지는 모두 누를 수 있고, 브리핑이 없는 날은 흐리게 보인다 */
function strip(date, dates, href, mark = true) {
  const from = monday(date);
  const older = dates.find((d) => d < from), newer = dates.findLast((d) => d > addDays(from, 6));
  const edge = (to, sign, label) => (to ? el("a", { class: "edge", href: href(to), "aria-label": label }, sign) : el("span", { class: "edge", "aria-hidden": "true" }));
  return el("nav", { class: "strip", "aria-label": "날짜 선택" }, edge(older, "‹", "이전 주"),
    [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const d = addDays(from, i), inner = [el("span", {}, DAYS[weekday(d)]), el("b", {}, String(+d.slice(8)))];
      const label = `${short(d)} ${DAYS[weekday(d)]}요일${d === me.today ? ", 오늘" : ""}${dates.includes(d) ? "" : ", 브리핑 없음"}`;
      const cls = `d${weekday(d)}${dates.includes(d) ? "" : " none"}${d === me.today ? " today" : ""}`;
      return d <= me.today ? el("a", { href: `/?d=${d}`, class: cls, "aria-label": label, "aria-current": mark && d === date && "date" }, ...inner)
        : el("span", { class: "none" }, ...inner);
    }), edge(newer, "›", "다음 주"));
}

async function dayView(asked) {
  const date = asked || me.today, w = weekday(date);
  const { dates, days: [day] } = await call(`/api/days?from=${date}&to=${date}`);
  paint(COLORS[w]);
  document.title = `${short(date)} AI 브리핑`;
  const picks = day?.items.filter((c) => c.field !== "paper" && c.result.verdict === "도입 추천").length;
  const line = !day ? "" : day.error ? "요약하지 못해 링크만 모았습니다" : !day.items.length ? "새로 소개할 소식이 없습니다"
    : `${day.merged ? "주말까지 " : ""}${day.items.length}건 중 ${picks ? `도입 추천 ${picks}건` : "도입 추천은 없습니다"}`;
  const top = el("header", { class: `top d${w}` }, el("div", { class: "wrap" },
    el("div", { class: "line" }, el("h1", { "aria-label": `${short(date)} ${DAYS[w]}요일` }, `${+date.slice(5, 7)}월`), line && el("p", {}, line)),
    strip(date, dates, (d) => `/?d=${d}`)));
  const prev = dates.find((d) => d < date), failed = Object.keys(day?.failed ?? {});
  if (!day) {
    const near = prev ?? dates.at(-1);
    return { top, body: [el("p", { class: "empty" }, date === me.today ? "아직 정리 전입니다. 매일 오전 9시에 정리합니다. " : `${short(date)}에는 정리한 브리핑이 없습니다. `,
      near && el("a", { href: `/?d=${near}` }, `${short(near)} 브리핑 보기`))] };
  }
  return { top, body: [
    day.error && warn("모든 모델이 요약에 실패했습니다. ", day.error),
    failed.length > 0 && warn(`가져오지 못한 곳: ${failed.join(", ")}`),
    browser(day.items.map((c) => ({ ...c, day: date })), { raw: day.raw }),
    day.model && el("p", { class: "foot" }, `${day.model} 모델이 정리했습니다.`, day.note && ` 예비 모델을 쓴 이유: ${day.note}`),
  ] };
}

async function weekView(asked) {
  const from = monday(asked || me.today), to = addDays(from, 6);
  const { dates, days } = await call(`/api/days?from=${from}&to=${to}`);
  paint("#16181d");
  document.title = "주간 AI 브리핑";
  // 최신 날짜부터 오므로 같은 소식은 처음 것만 남긴다
  const seen = new Set();
  const items = days.flatMap((d) => d.items.map((c) => ({ ...c, day: d.date }))).filter((c) => !seen.has(c.url) && seen.add(c.url));
  const bad = days.filter((d) => !d.ok).map((d) => short(d.date)).reverse();
  return {
    top: el("header", { class: "top plain" }, el("div", { class: "wrap" }, el("h1", { class: "small" }, `${short(from)}부터 ${short(to)}`),
      el("p", { class: "line" }, `${days.length}일 동안 ${items.length}건`), strip(from, dates, (d) => `/?w=${monday(d)}`, false))),
    body: [bad.length > 0 && warn(`정리에 실패한 날: ${bad.join(", ")}`), browser(items, { showDay: true, empty: "이 주에는 소식이 없습니다" })],
  };
}

function searchView(q) {
  paint("#16181d");
  document.title = "검색 - AI 브리핑";
  const result = el("div", { "aria-live": "polite" });
  const input = el("input", { type: "search", value: q, name: "q", placeholder: "예: codex, 음성 모델…", "aria-label": "검색어", autocomplete: "off", spellcheck: "false", enterkeyhint: "search", autocapitalize: "off" });
  let turn = 0, timer;
  const run = async () => {
    const mine = ++turn, word = input.value.trim();
    history.replaceState(null, "", `/?q=${encodeURIComponent(word)}`);
    if (!word) return result.replaceChildren(el("p", { class: "empty" }, "최근 30일 동안 소개한 소식에서 찾습니다."));
    try {
      const { items } = await call(`/api/search?q=${encodeURIComponent(word)}`);
      if (mine !== turn) return;
      result.replaceChildren(group("찾은 소식", items, { showDay: true, tag: true }) ?? el("p", { class: "empty" }, "찾은 소식이 없습니다. 더 짧은 단어로 찾아보세요."));
    } catch (e) {
      if (mine === turn) result.replaceChildren(warn(e.message));
    }
  };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  const form = el("form", { role: "search", onsubmit: (e) => { e.preventDefault(); clearTimeout(timer); run(); input.blur(); } }, input);
  run();
  if (!q && matchMedia("(pointer: fine)").matches) setTimeout(() => input.focus()); // 휴대폰에서는 자판이 갑자기 뜨지 않게 한다
  return { top: el("header", { class: "top plain" }, el("div", { class: "wrap" }, el("h1", { class: "small" }, "검색"), form)), body: [result] };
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
      const box = b.closest(".note,.foot");
      box.querySelector("[role=alert]")?.remove();
      box.append(el("p", { role: "alert" }, e.message));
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
  for (const a of $("bar").children) {
    if (a.dataset.view === view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  $("view").setAttribute("aria-busy", "true");
  let page;
  try {
    me = await call("/api/me");
    const pick = (k) => (isDate(p.get(k)) ? p.get(k) : null);
    page = view === "search" ? searchView(p.get("q")) : view === "week" ? await weekView(pick("w")) : await dayView(pick("d"));
  } catch (e) {
    if (e.status === 401) {
      $("app").hidden = true;
      $("login").hidden = false;
      return;
    }
    page = { top: "", body: [warn(e.status ? e.message : "연결하지 못했습니다. 인터넷 연결을 확인해 주세요."),
      el("p", { class: "foot" }, el("button", { type: "button", onclick: show }, "다시 시도"))] };
  }
  if (mine !== turn) return;
  $("login").hidden = true;
  $("app").hidden = false;
  const box = el("div", { class: "wrap" }, ...page.body);
  $("view").replaceChildren(page.top, box);
  $("view").removeAttribute("aria-busy");
  if (view === "search" || !page.top) return;
  // 알림 상태 확인은 느릴 수 있어 내용을 먼저 보여준 뒤에 한다
  const extra = await notices().catch(() => null);
  if (mine !== turn || !extra) return;
  box.prepend(...extra.top);
  box.append(extra.foot);
}

function go(href) {
  const url = new URL(href), tab = new URLSearchParams(location.search).get("t");
  if (tab && !url.searchParams.has("q")) url.searchParams.set("t", tab);
  history.pushState(null, "", url);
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
  b.textContent = "로그인 중…";
  $("login-error").textContent = "";
  try {
    await call("/api/login", "POST", { key: $("key").value });
    $("key").value = "";
    await show();
  } catch (err) {
    $("login-error").textContent = err.status === 401 ? "로그인 키가 맞지 않습니다. 대소문자와 -, _까지 확인해 주세요." : "연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.";
    $("key").focus();
  }
  b.disabled = false;
  b.textContent = "로그인";
});

show();
