"""AI 브리핑 수집기 (GitHub Actions에서 실행)

사용법: python3 briefing.py --collect-only   출처별 건수와 README 수를 출력. 실패한 출처가 있으면 종료 코드 1
시간대는 TZ=Asia/Seoul이어야 한다. GitHub 조회는 gh 명령(GH_TOKEN)을 쓴다.
"""
import argparse
import base64
import datetime as dt
import email.utils
import html
import json
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

WINDOW_DAYS = 7
RETRY_WAITS = (5, 30)
TOPIC = re.compile(r"claude|anthropic|codex|openai|gemini|\bgpt|\bagents?\b|agentic|\bmcp\b|\bllm", re.I)


def log(*a):
    print(f"{dt.datetime.now():%F %T}", *a, flush=True)


# ---------- 수집 ----------

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (personal-news-reader)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def gh(path):
    p = subprocess.run(["gh", "api", path], capture_output=True, text=True, timeout=60)
    if p.returncode:
        raise RuntimeError("gh: " + (p.stderr.strip() or "실패")[:150])
    return json.loads(p.stdout)


def plain(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def norm(url):
    u = urllib.parse.urlsplit(url)
    q = [(k, v) for k, v in urllib.parse.parse_qsl(u.query) if not k.startswith("utm_")]
    path = u.path.rstrip("/")
    if u.netloc.lower() == "github.com":
        path = path.lower()
    return urllib.parse.urlunsplit(("https", u.netloc.lower().removeprefix("www."), path, urllib.parse.urlencode(q), ""))


def item(field, title, url, desc="", **extra):
    return {"field": field, "title": plain(title), "url": url, "desc": desc, **extra}


def repo_item(field, r):
    return item(field, r["full_name"], r["html_url"], plain(r["description"])[:500], repo=r["full_name"],
                stars=r["stargazers_count"], created=r["created_at"][:10], pushed=r["pushed_at"][:10],
                license=(r.get("license") or {}).get("spdx_id"), archived=r["archived"])


def search_repos(field, query, n):
    q = urllib.parse.urlencode({"q": query, "sort": "stars", "per_page": n})
    return [repo_item(field, r) for r in gh("search/repositories?" + q)["items"]]


def src_trending(since, today):
    out, seen = [], set()
    for span, word, label in (("daily", "today", "오늘"), ("weekly", "this week", "이번 주")):
        for b in fetch(f"https://github.com/trending?since={span}").split("Box-row")[1:]:
            name = re.search(r'<h2.*?href="/([^"/]+/[^"/]+)"', b, re.S)
            if not name or name[1] in seen:
                continue
            seen.add(name[1])
            grow = re.search(r"([\d,]+) stars " + word, b)
            star = re.search(r'/stargazers".*?</svg>\s*([\d,]+)', b, re.S)
            desc = re.search(r'<p class="col-9[^>]*>(.*?)</p>', b, re.S)
            extra = {"growth": f"+{grow[1]} {label}"} if grow else {}
            if star:
                extra["stars"] = int(star[1].replace(",", ""))
            out.append(item("eco", name[1], "https://github.com/" + name[1], plain(desc[1]) if desc else "",
                            repo=name[1], **extra))
    if not out:
        raise RuntimeError("페이지 구조가 바뀐 듯함 (0건)")
    return out


def src_popular(since, today):
    return search_repos("eco", f"topic:claude-code pushed:>{today - dt.timedelta(30)}", 50)


def src_new(since, today):
    return search_repos("eco", f"claude code created:>{today - dt.timedelta(30)} stars:>100", 20)


def src_multi(since, today):
    return search_repos("agent", f"claude codex gemini pushed:>{today - dt.timedelta(30)} stars:>300", 40)


def src_claude_code(since, today):
    out = []
    for r in gh("repos/anthropics/claude-code/releases?per_page=20"):
        body = (r["body"] or "").strip()
        lines = [x for x in body.splitlines() if x.strip().startswith(("-", "*"))]
        if r["published_at"][:10] < str(since) or all("Bug fixes and reliability" in x for x in lines):
            continue
        out.append(item("agent", "Claude Code " + r["tag_name"].lstrip("v"), r["html_url"], body[:8000],
                        date=r["published_at"][:10], release="claude-code"))
    return out


def latest_release(repo, name, since):
    r = gh(f"repos/{repo}/releases/latest")
    if r["published_at"][:10] < str(since):
        return []
    ver = re.sub(r"^(rust-)?v", "", r["tag_name"])
    return [item("agent", f"{name} {ver}", r["html_url"], (r["body"] or "")[:5000], date=r["published_at"][:10])]


def src_codex(since, today):
    return latest_release("openai/codex", "Codex", since)


def src_gemini(since, today):
    return latest_release("google-gemini/gemini-cli", "Gemini CLI", since)


def rss(url, since):
    out = []
    items = list(ET.fromstring(fetch(url)).iter("item"))
    if not items:
        raise RuntimeError("RSS가 비어 있음")
    for x in items:
        date = email.utils.parsedate_to_datetime(x.findtext("pubDate")).astimezone().date()
        if date >= since:
            out.append(item("agent", x.findtext("title"), x.findtext("link"), plain(x.findtext("description"))[:600],
                            date=str(date)))
    return out[:15]


def src_openai(since, today):
    return rss("https://openai.com/news/rss.xml", since)


def src_google(since, today):
    return rss("https://blog.google/technology/ai/rss/", since)


def src_anthropic(since, today):
    page, found, out = fetch("https://www.anthropic.com/news"), 0, {}
    # 글 카드: 제목 링크 → 설명 → 날짜 순서
    for m in re.finditer(r'href="(/news/[^"/]+)"(?:(?!href="/news/).)*?<h\d[^>]*>(.*?)</h\d>(.*?)<time[^>]*>([^<]+)</time>',
                         page, re.S):
        try:
            date = dt.datetime.strptime(m[4].strip(), "%b %d, %Y").date()
        except ValueError:
            continue
        found += 1
        desc = re.search(r"<p[^>]*>(.*?)</p>", m[3], re.S)
        if date >= since:
            out.setdefault(m[1], item("agent", m[2], "https://www.anthropic.com" + m[1],
                                      plain(desc[1])[:600] if desc else "", date=str(date)))
    if not found:
        raise RuntimeError("페이지 구조가 바뀐 듯함 (0건)")
    return list(out.values())


def src_hn(since, today):
    ts, out = int(time.mktime(since.timetuple())), {}
    for q in ("claude", "codex", "gemini", "coding agent"):
        p = urllib.parse.urlencode({"query": q, "tags": "story", "hitsPerPage": 30,
                                    "numericFilters": f"points>50,created_at_i>{ts}"})
        for h in json.loads(fetch("https://hn.algolia.com/api/v1/search?" + p))["hits"]:
            if TOPIC.search(h["title"]):
                talk = "https://news.ycombinator.com/item?id=" + h["objectID"]
                out[h["objectID"]] = item("agent", h["title"], h.get("url") or talk, plain(h.get("story_text"))[:1000],
                                          date=h["created_at"][:10], hn_points=h["points"])
    return sorted(out.values(), key=lambda x: -x["hn_points"])[:20]


def src_papers(since, today):
    papers = json.loads(fetch("https://huggingface.co/api/daily_papers?limit=100"))
    low = str(today - dt.timedelta(WINDOW_DAYS))
    out = [item("paper", p["title"], "https://arxiv.org/abs/" + p["paper"]["id"], plain(p["summary"])[:2000],
                date=p["paper"].get("submittedOnDailyAt", p["publishedAt"])[:10], upvotes=p["paper"].get("upvotes", 0),
                code=p["paper"].get("githubRepo"))
           for p in papers if p["paper"].get("submittedOnDailyAt", p["publishedAt"])[:10] >= low]
    if not out:
        raise RuntimeError("최근 논문 0건")
    return sorted(out, key=lambda x: -x["upvotes"])


# (이름, 분야, 함수, 중복을 뺀 뒤 남길 최대 건수)
SOURCES = [
    ("GitHub Trending", "eco", src_trending, 40), ("GitHub 신규 저장소", "eco", src_new, 15),
    ("GitHub 인기 저장소", "eco", src_popular, 15), ("Claude Code 릴리스", "agent", src_claude_code, 20),
    ("Codex 릴리스", "agent", src_codex, 1), ("Gemini CLI 릴리스", "agent", src_gemini, 1),
    ("Anthropic 뉴스", "agent", src_anthropic, 10), ("OpenAI 뉴스", "agent", src_openai, 10),
    ("Google AI 뉴스", "agent", src_google, 10), ("Hacker News", "agent", src_hn, 15),
    ("에이전트 도구 검색", "agent", src_multi, 10), ("Hugging Face 논문", "paper", src_papers, 12),
]


def run_source(source, since, today, broken):
    name, _, fn, _ = source
    for wait in (*RETRY_WAITS, None):
        try:
            if name == broken:
                raise RuntimeError("시험용 실패")
            return fn(since, today), None
        except Exception as e:
            err = f"{type(e).__name__}: {e}"[:200]
            log(f"수집 실패 [{name}] {err}")
            if wait is None or name == broken:
                return [], err
            time.sleep(wait)


def collect(since, today, broken=None):
    """출처별 결과 목록과 실패한 출처 {이름: 원인}"""
    with ThreadPoolExecutor(6) as pool:
        res = list(pool.map(lambda s: run_source(s, since, today, broken), SOURCES))
    return [r for r, _ in res], {s[0]: err for s, (_, err) in zip(SOURCES, res) if err}


# ---------- 거르기 ----------

def select(groups, history, carried):
    last = {r["url"]: r for r in history}
    used, out = {norm(c["url"]) for c in carried}, []
    for (via, _, _, limit), rows in zip(SOURCES, groups):
        n = 0
        for c in rows:
            key = norm(c["url"])
            if n >= limit or key in used:
                continue
            if key in last:
                old = last[key].get("stars")
                now = c.get("stars")
                if not (c.get("repo") and old and now and now >= old * 2 and now - old >= 1000):
                    continue
                c["again"] = f"재등장: {last[key]['date']} 이후 ★ {old:,} → {now:,}"
            used.add(key)
            c["via"] = via
            out.append(c)
            n += 1
    # Claude Code는 여러 버전을 한 항목으로 묶고, 내용이 가장 많은 버전에 링크한다
    rel = [c for c in out if c.get("release")]
    if len(rel) > 1:
        main = max(rel, key=lambda c: len(c["desc"]))
        vers = sorted((c["title"].split()[-1] for c in rel), key=lambda v: [int(x) for x in re.findall(r"\d+", v)])
        merged = dict(main, title=f"Claude Code {vers[0]}~{vers[-1]}", urls=[c["url"] for c in rel],
                      desc="\n\n".join(f"## {c['title']}\n{c['desc'][:8000 if c is main else 2500]}" for c in rel)[:16000])
        out = [merged if c is main else c for c in out if c is main or not c.get("release")]
    return out


def add_readme(c):
    try:
        if "license" not in c:
            c.update({k: v for k, v in repo_item(c["field"], gh("repos/" + c["repo"])).items()
                      if k in ("stars", "created", "pushed", "license", "archived")})
        text = base64.b64decode(gh(f"repos/{c['repo']}/readme")["content"]).decode("utf-8", "replace")
        c["readme"] = re.sub(r"\n{2,}", "\n", re.sub(r"<[^>]+>|!?\[[^\]]*\]\([^)]*\)", "", text)).strip()[:2000]
        return True
    except Exception as e:
        log(f"README 없음 [{c['repo']}] {str(e)[:100]}")
        return False


# ---------- 실행 ----------

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--collect-only", action="store_true", required=True)
    p.add_argument("--break", dest="broken", help="시험용: 실패시킬 출처 이름")
    a = p.parse_args()
    if time.strftime("%z") != "+0900":
        sys.exit("TZ=Asia/Seoul로 실행해야 한다")
    today = dt.date.today()
    groups, failed = collect(today - dt.timedelta(WINDOW_DAYS), today, a.broken)
    for s, g in zip(SOURCES, groups):
        print(f"{'실패' if s[0] in failed else '정상'}  {len(g):>3}건  {s[0]}  {failed.get(s[0], '')}")
    cands = select(groups, [], [])
    repos = [c for c in cands if c.get("repo")]
    with ThreadPoolExecutor(6) as pool:
        got = sum(pool.map(add_readme, repos))
    log(f"후보 {len(cands)}건, README {got}/{len(repos)}")
    sys.exit(1 if failed or got < len(repos) / 2 else 0)


if __name__ == "__main__":
    main()
