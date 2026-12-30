// 수집 시각에 울리는 알람. 시각을 바꾸면 알람을 새로 등록하고, 멈추면 해제한다
import { addDays, kstDate, loadSettings, minutesSince } from "./store.js";
import { watch } from "./watch.js";

const RETRY = 5 * 60e3; // 결과가 올 때까지 다시 확인하는 간격
const WINDOW = 60; // 수집 시각부터 이만큼(분)만 확인한다

/** 다음 수집 시각. 정한 시각에서 한 시간이 지나지 않았으면 지금 */
export function nextStart(time, now) {
  const minute = minutesSince(time, now);
  if (minute >= 0 && minute < WINDOW) return now;
  return Date.parse(`${addDays(kstDate(now), minute < 0 ? 0 : 1)}T${time}:00+09:00`);
}

/** Durable Object. 하나만 만들어 알람 하나를 관리한다 */
export class Timer {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
  }

  /** /reset은 설정이 바뀌었을 때, /ensure는 알람이 끊겼는지 확인할 때 부른다 */
  async fetch(request) {
    const { paused, time } = await loadSettings(this.env.DB);
    let next = await this.storage.getAlarm();
    if (paused) {
      await this.storage.deleteAlarm();
      next = null;
    } else if (next === null || new URL(request.url).pathname === "/reset") {
      next = nextStart(time, Date.now());
      await this.storage.setAlarm(next);
    }
    return Response.json({ next });
  }

  alarm() {
    return this.run(Date.now());
  }

  async run(now) {
    let next = now + RETRY;
    try {
      const { paused, time } = await loadSettings(this.env.DB);
      if (paused) return;
      const minute = minutesSince(time, now), active = minute >= 0 && minute < WINDOW;
      const done = active && (await watch(this.env, now, minute));
      if (!active || done || minute + RETRY / 60e3 >= WINDOW) {
        next = minute < 0 ? nextStart(time, now) : Date.parse(`${addDays(kstDate(now), 1)}T${time}:00+09:00`);
      }
    } catch (e) {
      console.error("알람 처리 실패, 5분 뒤 다시 시도", e);
    }
    await this.storage.setAlarm(next);
  }
}

export async function timer(env, action) {
  const res = await env.TIMER.get(env.TIMER.idFromName("main")).fetch(`https://timer/${action}`);
  return res.json();
}
