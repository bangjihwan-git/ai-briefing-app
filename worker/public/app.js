const $ = (id) => document.getElementById(id);
const say = (text) => { $("status").textContent = text; };

async function call(path, body) {
  const res = await fetch(path, body && {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `오류 ${res.status}`), { status: res.status });
  return data;
}

let vapid;

async function start() {
  const day = new URLSearchParams(location.search).get("d");
  $("opened").hidden = !day;
  $("opened").textContent = day ? `알림으로 열린 날짜: ${day}` : "";
  try {
    vapid = (await call("/api/me")).vapid;
    $("login").hidden = true;
    $("home").hidden = false;
  } catch (e) {
    $("home").hidden = true;
    $("login").hidden = e.status !== 401;
    if (e.status !== 401) say(e.message);
  }
  const reg = await navigator.serviceWorker?.getRegistration();
  const sub = await reg?.pushManager?.getSubscription();
  $("info").textContent = [
    `홈 화면 앱으로 실행: ${matchMedia("(display-mode: standalone)").matches ? "예" : "아니요"}`,
    `알림 지원: ${"PushManager" in window ? "예" : "아니요 (아이폰은 홈 화면에 추가한 뒤 열어야 함)"}`,
    `알림 권한: ${"Notification" in window ? Notification.permission : "없음"}`,
    `이 기기 구독: ${sub ? "있음" : "없음"}`,
  ].join("\n");
}

async function run(button, work) {
  button.disabled = true;
  say("");
  try {
    say(await work());
  } catch (e) {
    say(`실패: ${e.message}`);
  }
  button.disabled = false;
}

$("login").addEventListener("submit", (e) => {
  e.preventDefault();
  run(e.submitter ?? e.target.querySelector("button"), async () => {
    await call("/api/login", { key: $("key").value });
    $("key").value = "";
    await start();
    return "로그인했습니다";
  });
});

$("on").addEventListener("click", (e) => run(e.target, async () => {
  if (!("PushManager" in window)) throw new Error("이 화면에서는 알림을 켤 수 없습니다");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("알림이 허용되지 않았습니다");
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapid });
  await call("/api/subs", sub.toJSON());
  await start();
  return "알림을 켰습니다";
}));

$("test").addEventListener("click", (e) => run(e.target, async () => {
  await call("/api/test-push", {});
  return "10초 뒤에 보냅니다. 지금 앱을 닫고 화면을 잠그세요";
}));

start();
