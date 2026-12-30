import datetime as dt
import time
import unittest
from unittest import mock

import briefing as b

MON, SAT = dt.date(2027, 1, 4), dt.date(2027, 1, 2)


def cand(i, field="eco", **kw):
    return {"id": f"{field}{i}", "field": field, "title": f"t{i}", "url": f"https://github.com/x/r{i}", "desc": "설명", **kw}


def res(i, field="eco", verdict="지켜보기", **kw):
    return {"id": f"{field}{i}", "title_ko": "제목", "summary": ["요약"], "practical_use": "", "verdict": verdict, "reason": "이유", **kw}


def saved(date, notified, *ids):
    return {"date": date, "notified": notified, "items": [{**cand(i), "result": res(i), "installed": True} for i in ids]}


class Rules(unittest.TestCase):
    def test_carry_over(self):
        days = [saved("2027-01-01", True, 1), saved("2027-01-02", False, 2), saved("2027-01-03", False, 3)]
        got = b.carry_over(days, MON)
        self.assertEqual([c["title"] for c in got], ["t2", "t3"])
        self.assertIn("earlier", got[0])
        self.assertEqual(b.carry_over(days, SAT + dt.timedelta(1)), [])
        self.assertEqual(len(b.carry_over(days, MON + dt.timedelta(1))), 2)  # 월요일 실패 → 화요일
        self.assertEqual(b.carry_over(days + [saved("2027-01-04", True, 4)], MON + dt.timedelta(1)), [])

    def test_compose(self):
        c = [{"field": "eco", "result": res(1, verdict="도입 추천")}]
        self.assertEqual(b.compose(c, {}, None, False, False), "1건 · 도입 추천 1")
        self.assertEqual(b.compose(c, {"HN": "x"}, None, True, False), "1건 · 도입 추천 1 · 주말 소식 포함 / 수집 실패: HN")
        self.assertIsNone(b.compose(c, {}, None, False, True))
        self.assertIn("실패", b.compose([], {}, "x", False, True))
        self.assertIn("수집하지 못함", b.compose([], {s[0]: "x" for s in b.SOURCES}, None, False, True))

    def test_prompt_is_public_only(self):
        p = b.make_prompt([cand(1, installed=True, via="출처XYZ", repo="x/r1")], False)
        for word in ("installed", "출처XYZ", "https://github.com/x/r1"):
            self.assertNotIn(word, p)

    def test_check_results(self):
        repo = dict(repo="x/r", license="MIT", pushed=str(MON), archived=False)
        cands = [cand(1, **repo), cand(2, **{**repo, "license": None}), cand(3, **{**repo, "pushed": "2026-01-01"}),
                 cand(4, "agent", hn_points=60, desc="")] + [cand(i, "paper") for i in range(5, 15)]
        rs = [res(1, verdict="도입 추천"), res(1), res(99), res(2, verdict="도입 추천"), res(3, verdict="도입 추천"),
              res(4, "agent", "도입 추천")] + [res(i, "paper") for i in range(5, 15)]
        out = b.check_results(rs, cands, MON, 15)
        self.assertEqual([c["result"]["verdict"] for c in out[:4]], ["도입 추천", "지켜보기", "지켜보기", "지켜보기"])
        self.assertEqual(sum(c["field"] == "paper" for c in out), b.MAX_PAPER)
        few = b.check_results(rs, cands, MON, 2)  # 논문은 상한과 따로 센다
        self.assertEqual(sum(c["field"] != "paper" for c in few), 2)
        self.assertEqual(sum(c["field"] == "paper" for c in few), b.MAX_PAPER)

    def test_select_history(self):
        groups = [[] for _ in b.SOURCES]
        groups[0] = [cand(1, repo="x/r1", stars=1500), cand(2, repo="x/r2", stars=2500), cand(3, repo="x/r3")]
        hist = [{"url": "https://github.com/x/r1", "date": "2026-12-01", "stars": 1000},
                {"url": "https://github.com/x/r2", "date": "2026-12-01", "stars": 1000}]
        out = b.select(groups, hist, [])
        self.assertEqual([c["title"] for c in out], ["t2", "t3"])
        self.assertIn("재등장", out[0]["again"])

    def test_valid_items(self):
        self.assertEqual(len(b.valid_items({"items": [res(1), {**res(2), "verdict": "좋음"}, {**res(3), "summary": "글"}, "x"]})), 1)
        for bad in ([], {}, {"items": {}}):
            with self.assertRaises(RuntimeError):
                b.valid_items(bad)

    def test_paid_model_refused(self):
        for m in ("z-ai/glm-5.3", "openrouter/auto"):
            with self.assertRaises(ValueError):
                b.ask_openrouter(m, "", 1)
        self.assertTrue(all(m.endswith(":free") for m in b.FREE_MODELS))

    def test_error_hides_email(self):
        self.assertNotIn("a@b.com", b.hide(RuntimeError("user a@b.com limit")))


class PastDay(unittest.TestCase):
    """놓친 날을 나중에 만들 때"""
    DAY = dt.date.today() - dt.timedelta(3)

    @staticmethod
    def release(d, tag, pre):
        return {"published_at": f"{d}T00:00:00Z", "tag_name": tag, "html_url": "u", "body": "- 새 기능", "isPrerelease": pre, "isDraft": False}

    @staticmethod
    def page(rows, more=False):
        return {"data": {"repository": {"releases": {"pageInfo": {"hasNextPage": more, "endCursor": "c"}, "nodes": rows}}}}

    def test_ranking_sources_are_skipped(self):
        with mock.patch.object(b, "fetch", side_effect=AssertionError), mock.patch.object(b, "gh", side_effect=AssertionError):
            for f in (b.src_trending, b.src_popular, b.src_multi):
                self.assertEqual(f(self.DAY, self.DAY), [])

    def test_later_release_is_excluded(self):
        r = lambda d: self.release(d, "v1", False)
        with mock.patch.object(b, "gh", return_value=self.page([r(self.DAY + dt.timedelta(1)), r(self.DAY), r(self.DAY - dt.timedelta(5))])):
            self.assertEqual([c["date"] for c in b.src_claude_code(self.DAY - dt.timedelta(1), self.DAY)], [str(self.DAY)])

    def test_finds_old_release_behind_prereleases(self):
        r, later = self.release, self.DAY + dt.timedelta(1)
        pages = [self.page([r(later, "rust-v3-alpha", True), r(later, "rust-v3", False)], more=True),
                 self.page([r(self.DAY, "rust-v2-alpha", True), r(self.DAY, "rust-v2", False)])]
        with mock.patch.object(b, "gh", side_effect=pages):
            self.assertEqual([c["title"] for c in b.src_codex(self.DAY, self.DAY)], ["Codex 2"])

    def test_build(self):
        state = {"history": [], "days": [saved(str(self.DAY - dt.timedelta(1)), False, 9)]}
        groups = [[cand(1)]] + [[] for _ in b.SOURCES[1:]]
        with mock.patch.object(b, "collect", return_value=(groups, {})) as collect, mock.patch.object(b, "log"), \
                mock.patch.object(b, "judge", side_effect=lambda p, check, t: (check([res(0)]), "m", None, None)):
            out = b.build(state, self.DAY)
        self.assertEqual(collect.call_args[0][:2], (self.DAY - dt.timedelta(1), self.DAY))
        self.assertEqual([c["title"] for c in out["items"]], ["t1"])  # 주말 소식을 섞지 않는다
        self.assertTrue(out["again"])
        self.assertIn(f"{self.DAY.day}일 1건", out["message"])
        self.assertIn("나중에", out["note"])


class Fallback(unittest.TestCase):
    def run_judge(self, claude, free, left=600):
        """free: {모델 순서: (지연, 결과 또는 오류)}"""
        def ask_free(model, prompt, limit):
            delay, r = free[b.FREE_MODELS.index(model)]
            time.sleep(delay)
            if isinstance(r, Exception):
                raise r
            return r, model
        with mock.patch.object(b, "ask_claude", side_effect=claude), mock.patch.object(b, "ask_openrouter", ask_free), \
                mock.patch.object(b.time, "sleep", lambda s, real=time.sleep: real(min(s, 0.5))), mock.patch.object(b, "log"):
            return b.judge("", lambda x: x, time.time() - 600 + left)

    ERR = RuntimeError("한도")

    def test_claude_ok(self):
        self.assertEqual(self.run_judge([([1], "sonnet")], {}), ([1], "sonnet", None, None))

    def test_claude_second_try(self):
        self.assertEqual(self.run_judge([self.ERR, ([1], "sonnet")], {})[1], "sonnet")

    def test_prefers_order_over_speed(self):
        got = self.run_judge([self.ERR] * 2, {0: (0.2, ["a"]), 1: (0, ["b"]), 2: (0, ["c"])})
        self.assertEqual(got[:2], (["a"], b.FREE_MODELS[0]))
        self.assertIn("한도", got[2])

    def test_skips_failed_and_empty(self):
        self.assertEqual(self.run_judge([self.ERR] * 2, {0: (0, self.ERR), 1: (0, []), 2: (0.1, ["c"])})[0], ["c"])

    def test_late_first_model(self):
        got = self.run_judge([self.ERR] * 2, {0: (0.5, ["a"]), 1: (0, ["b"]), 2: (0, self.ERR)}, left=0.8)
        self.assertIn(got[0], (["a"], ["b"]))

    def test_all_fail(self):
        got = self.run_judge([self.ERR] * 2, {i: (0, self.ERR) for i in range(3)})
        self.assertEqual(got[0], [])
        self.assertIn("한도", got[3])


if __name__ == "__main__":
    unittest.main()
