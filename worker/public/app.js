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
const clock = (t) => `${t < "12" ? "오전" : "오후"} ${+t.slice(0, 2) % 12 || 12}시${t.endsWith("30") ? " 30분" : ""}`;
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
function row(c, { showDay = false, tag = false } = {}) {
  const r = c.result, host = URL.canParse(c.url) ? new URL(c.url).host.replace(/^www\./, "") : "";
  return el("details", { class: "item" },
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
function browser(items, raw = []) {
  // 고른 탭은 주소에 두어 날짜를 옮기거나 뒤로 가도 유지한다
  const asked = new URLSearchParams(location.search).get("t");
  let tab = asked in FIELDS ? asked : "all";
  const box = el("div");
  const draw = () => {
    const inTab = (c) => tab === "all" || c.field === tab;
    const mine = items.filter(inTab), links = raw.filter(inTab);
    const by = (v, paper) => mine.filter((c) => c.result.verdict === v && (paper === undefined || (c.field === "paper") === paper));
    const opt = { tag: tab === "all" };
    const groups = links.length ? [el("ul", { class: "raw" }, links.map((c) => el("li", {}, out(c.url, c.title))))]
      : tab === "all" ? [
        group("도입 추천", by("도입 추천", false), opt),
        group("지켜보기", by("지켜보기", false), opt),
        group("논문", mine.filter((c) => c.field === "paper"), opt),
        group("넘기기", by("넘기기", false), opt, true)]
        : VERDICTS.map((v, i) => group(v, by(v), opt, i === 2));
    const had = document.activeElement?.closest?.(".tabs");
    box.replaceChildren(
      el("div", { class: "tabs", role: "group", "aria-label": "분야" }, Object.entries({ all: "전체", ...FIELDS }).map(([f, name]) =>
        el("button", { type: "button", "aria-pressed": String(f === tab), onclick: () => pick(f) }, name,
          items.length > 0 && el("b", {}, String(f === "all" ? items.length : items.filter((c) => c.field === f).length))))),
      ...(groups.some(Boolean) ? groups.filter(Boolean) : [el("p", { class: "empty" }, "새로 소개할 소식이 없습니다")]));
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
const gear = () => {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", "M4 7h9m5 0h2M4 17h2m5 0h9M15.5 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM8.5 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z");
  svg.append(path);
  return el("a", { class: "gear", href: "/?s", "aria-label": "설정" }, svg);
};
const paint = (color) => { document.querySelector("meta[name=theme-color]").content = color; };

/** 한 주 달력. 오늘까지는 모두 누를 수 있고, 브리핑이 없는 날은 흐리게 보인다 */
function strip(date, dates) {
  const from = monday(date);
  const older = dates.find((d) => d < from), newer = dates.findLast((d) => d > addDays(from, 6));
  const edge = (to, sign, label) => (to ? el("a", { class: "edge", href: `/?d=${to}`, "aria-label": label }, sign) : el("span", { class: "edge", "aria-hidden": "true" }));
  return el("nav", { class: "strip", "aria-label": "날짜 선택" }, edge(older, "‹", "이전 주"),
    [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const d = addDays(from, i), inner = [el("span", {}, DAYS[weekday(d)]), el("b", {}, String(+d.slice(8)))];
      const label = `${short(d)} ${DAYS[weekday(d)]}요일${d === me.today ? ", 오늘" : ""}${dates.includes(d) ? "" : ", 브리핑 없음"}`;
      const cls = `d${weekday(d)}${dates.includes(d) ? "" : " none"}${d === me.today ? " today" : ""}`;
      return d <= me.today ? el("a", { href: `/?d=${d}`, class: cls, "aria-label": label, "aria-current": d === date && "date" }, ...inner)
        : el("span", { class: "none" }, ...inner);
    }), edge(newer, "›", "다음 주"));
}

async function dayView(asked) {
  const date = asked || me.today, w = weekday(date);
  const { dates, pending, days: [day] } = await call(`/api/days?from=${date}&to=${date}`);
  paint(COLORS[w]);
  document.title = `${short(date)} AI 브리핑`;
  const picks = day?.items.filter((c) => c.field !== "paper" && c.result.verdict === "도입 추천").length;
  const line = !day ? "" : day.error ? "요약하지 못해 링크만 모았습니다" : !day.items.length ? "새로 소개할 소식이 없습니다"
    : `${day.merged ? "주말까지 " : ""}${day.items.length}건 중 ${picks ? `도입 추천 ${picks}건` : "도입 추천은 없습니다"}`;
  const top = el("header", { class: `top d${w}` }, el("div", { class: "wrap" },
    el("div", { class: "line" }, el("h1", { "aria-label": `${short(date)} ${DAYS[w]}요일` }, `${+date.slice(5, 7)}월`), line && el("p", {}, line), gear()),
    strip(date, dates)));
  const prev = dates.find((d) => d < date), failed = Object.keys(day?.failed ?? {});
  if (!day) {
    const near = prev ?? dates.at(-1);
    return { top, body: [el("p", { class: "empty" }, date === me.today ? me.paused ? "오늘은 아직 정리하지 않았습니다. " : `아직 정리 전입니다. 매일 ${clock(me.time)}에 정리합니다. ` : `${short(date)}에는 정리한 브리핑이 없습니다. `,
      near && el("a", { href: `/?d=${near}` }, `${short(near)} 브리핑 보기`)),
    date > addDays(me.today, -30) && fetcher(date, pending)] };
  }
  return { top, body: [
    day.error && warn("모든 모델이 요약에 실패했습니다. ", day.error),
    !day.ok && date > addDays(me.today, -30) && fetcher(date, pending, "다시 정리하기"),
    failed.length > 0 && warn(`가져오지 못한 곳: ${failed.join(", ")}`),
    browser(day.items.map((c) => ({ ...c, day: date })), day.raw),
    day.model && el("p", { class: "foot" }, `${day.model} 모델이 정리했습니다.`, day.note && ` ${day.note}`),
  ] };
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

/** 브리핑이 없는 날을 가져오는 버튼. 끝나면 그날 화면을 연다. 이미 가져오는 중이면 진행 상태부터 보인다 */
function fetcher(date, pending, label = "이 날 브리핑 가져오기") {
  const status = el("p", { role: "status" });
  const wait = async () => {
    b.disabled = true;
    b.textContent = "가져오는 중…";
    status.textContent = `${short(date)} 소식을 모아 정리하고 있습니다. 보통 1~2분 걸립니다. 앱을 닫아도 되고, 끝나면 알림이 옵니다.`;
    for (;;) {
      await new Promise((r) => setTimeout(r, 6000));
      if (!b.isConnected) return;
      const now = await call(`/api/days?from=${date}&to=${date}`).catch(() => null);
      if (!b.isConnected) return;
      if (!now || now.pending.includes(date)) continue;
      if (now.days.length) return go(`${location.origin}/?d=${date}`);
      break;
    }
    status.textContent = "가져오지 못했습니다. 다시 눌러 주세요.";
    b.textContent = label;
    b.disabled = false;
  };
  const b = el("button", { type: "button", class: "main", onclick: async () => {
    b.disabled = true;
    status.textContent = "요청하는 중…";
    try {
      await call("/api/fetch-day", "POST", { date });
    } catch (e) {
      status.textContent = e.message;
      b.disabled = false;
      return;
    }
    wait();
  } }, label);
  if (pending.includes(date)) setTimeout(wait);
  return el("div", { class: "ask" }, b, status);
}

/** 켜고 끄는 줄 */
function toggle(name, help, on, work) {
  const id = `sw-${name.length}-${help.length}`, status = el("p", { class: "help", role: "alert" });
  const b = el("button", { type: "button", role: "switch", class: "switch", "aria-checked": String(on), "aria-labelledby": id, onclick: async () => {
    const next = b.getAttribute("aria-checked") !== "true";
    b.disabled = true;
    status.textContent = "";
    try {
      await work(next);
      b.setAttribute("aria-checked", String(next));
    } catch (e) {
      status.textContent = e.message;
    }
    b.disabled = false;
  } });
  return el("div", { class: "set" }, el("div", { class: "text" }, el("h2", { id }, name), el("p", { class: "help" }, help), status), b);
}

async function settingsView() {
  paint("#16181d");
  document.title = "설정 - AI 브리핑";
  const { dates, bad, pending } = await call(`/api/days?from=${me.today}&to=${me.today}`);
  const missing = Array.from({ length: 30 }, (_, i) => addDays(me.today, -i)).filter((d) => !dates.includes(d) || bad.includes(d));
  const select = el("select", { "aria-label": "가져올 날짜" }, missing.map((d) =>
    el("option", { value: d, selected: d === pending[0] }, `${short(d)} ${DAYS[weekday(d)]}요일${d === me.today ? " (오늘)" : ""}${pending.includes(d) ? " - 가져오는 중" : bad.includes(d) ? " - 실패한 날" : ""}`)));
  const slot = el("div");
  const place = () => slot.replaceChildren(fetcher(select.value, pending, "가져오기"));
  select.addEventListener("change", place);
  if (missing.length) place();
  const saved = el("p", { class: "help", role: "status" });
  const when = el("select", { "aria-label": "수집 시각", disabled: me.paused, onchange: async () => {
    when.disabled = true;
    saved.textContent = "저장하는 중…";
    try {
      const { next } = await call("/api/time", "POST", { time: when.value });
      me.time = when.value;
      const done = dates.includes(me.today), first = new Date(next + 9 * 3600e3).toISOString().slice(0, 10);
      saved.textContent = "저장했습니다. " + (!done && next <= Date.now() + 60e3 ? "오늘 브리핑을 지금 모으기 시작합니다."
        : `${done || first > me.today ? "내일" : "오늘"}부터 ${clock(me.time)}에 모읍니다.`);
    } catch (e) {
      when.value = me.time;
      saved.textContent = `저장하지 못했습니다. ${e.message}`;
    }
    when.disabled = me.paused;
  } }, Array.from({ length: 47 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`).map((t) =>
    el("option", { value: t, selected: t === me.time }, clock(t))));
  const push = pushable() && Notification.permission === "granted" && !localStorage.getItem("no-push") && !!(await subscription());
  return {
    top: el("header", { class: "top plain" }, el("div", { class: "wrap" }, el("h1", { class: "small" }, "설정"))),
    body: [
      pushable() ? toggle("이 기기 알림", "브리핑이 준비되거나 실패하면 알려 줍니다.", push, (on) => (on ? turnOn() : turnOff()))
        : el("div", { class: "set" }, el("div", { class: "text" }, el("h2", {}, "이 기기 알림"), el("p", { class: "help" }, "이 브라우저에서는 알림을 받을 수 없습니다."))),
      toggle("매일 자동 수집", "끄면 다시 켤 때까지 새 브리핑을 만들지 않습니다. 지난 브리핑은 그대로 볼 수 있습니다.", !me.paused,
        async (on) => { await call("/api/pause", "POST", { paused: !on }); me.paused = !on; when.disabled = !on; }),
      el("section", { class: "set tall" }, el("h2", {}, "수집 시각"),
        el("p", { class: "help" }, "이 시각에 모으기 시작해 보통 2~3분 뒤 알림이 옵니다."), when, saved),
      el("section", { class: "set tall" }, el("h2", {}, "놓친 날 가져오기"),
        el("p", { class: "help" }, "최근 30일 가운데 브리핑이 없는 날을 고르세요. 그날의 출시 소식, 뉴스, 논문으로 만들고 GitHub 인기 순위는 빠집니다."),
        missing.length ? [select, slot] : el("p", {}, "빠진 날이 없습니다.")),
    ],
  };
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

/** 위쪽 안내 */
async function notices() {
  const top = me.expiring.map((t) => warn(t.days > 0 ? `${t.name}이 ${t.days}일 뒤(${t.date}) 만료됩니다. 새로 등록해 주세요.` : `${t.name}이 만료되었습니다. 새로 등록해 주세요.`));
  if (me.paused) {
    top.push(el("div", { class: "note" }, "자동 수집을 멈춰 두었습니다.",
      el("div", { class: "row" }, button("다시 시작", () => call("/api/pause", "POST", { paused: false }), "main"))));
  }
  if (!pushable()) return top;
  await keepAlive();
  if (localStorage.getItem("no-push") || (Notification.permission === "granted" && (await subscription()))) return top;
  top.push(el("div", { class: "note" }, "이 기기의 알림이 꺼져 있습니다.",
    el("div", { class: "row" }, button("알림 켜기", turnOn, "main"), button("받지 않기", turnOff))));
  return top;
}

// ---------- 시작 ----------

let turn = 0;

async function show() {
  const mine = ++turn;
  const p = new URLSearchParams(location.search);
  const view = p.has("s") ? "settings" : p.has("q") ? "search" : "today";
  for (const a of $("bar").children) {
    if (a.dataset.view === view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  $("view").setAttribute("aria-busy", "true");
  let page;
  try {
    me = await call("/api/me");
    const pick = (k) => (isDate(p.get(k)) ? p.get(k) : null);
    page = view === "settings" ? await settingsView() : view === "search" ? searchView(p.get("q")) : await dayView(pick("d"));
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
  const box = el("div", { class: "wrap" }, ...page.body.filter(Boolean));
  $("view").replaceChildren(page.top, box);
  $("view").removeAttribute("aria-busy");
  if (view === "search" || view === "settings" || !page.top) return;
  // 알림 상태 확인은 느릴 수 있어 내용을 먼저 보여준 뒤에 한다
  const extra = await notices().catch(() => []);
  if (mine === turn) box.prepend(...extra);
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
