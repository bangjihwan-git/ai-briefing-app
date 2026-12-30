CREATE TABLE IF NOT EXISTS days (
  date TEXT PRIMARY KEY,
  ok INTEGER NOT NULL,
  merged INTEGER NOT NULL,
  notified INTEGER NOT NULL,      -- 평일이면 1. 주말 소식을 월요일에 합칠지 정하는 값
  model TEXT,
  note TEXT,                      -- 예비 모델로 넘어간 이유
  error TEXT,                     -- 모든 모델이 실패한 이유
  failed TEXT NOT NULL,           -- {출처: 원인}
  raw TEXT NOT NULL,              -- 요약에 실패한 날의 제목·링크
  message TEXT,                   -- 알림 내용. 알리지 않는 날은 NULL
  pushed_at TEXT
);
CREATE TABLE IF NOT EXISTS items (
  date TEXT NOT NULL,
  pos INTEGER NOT NULL,
  url TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT NOT NULL,           -- 원문 설명. 월요일에 다시 판단할 때만 쓴다
  text TEXT NOT NULL,             -- 검색 대상
  PRIMARY KEY (date, pos)
);
CREATE TABLE IF NOT EXISTS history (
  url TEXT NOT NULL,
  date TEXT NOT NULL,
  stars INTEGER,
  PRIMARY KEY (url, date)
);
CREATE TABLE IF NOT EXISTS runs (
  date TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  alerted_at TEXT
);
CREATE TABLE IF NOT EXISTS subs (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (     -- 놓친 날 가져오기 요청
  date TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
