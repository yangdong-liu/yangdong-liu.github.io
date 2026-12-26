"""Offline sync tests. Every write is confined to a temporary directory."""

import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

import requests

import sync


def html(ids, start, *, missing=(), ratings=None, notes=None):
    """Render the desktop public view, including gaps in Douban's page count."""
    total = len(ids)
    rows = []
    for sid in ids[start : start + sync.PAGE]:
        if sid in missing:
            continue
        rating = (ratings or {}).get(sid, 4)
        note = (notes or {}).get(sid, "短评")
        rows.append(
            f"""
          <div class="item comment-item">
            <div class="pic"><a href="https://movie.douban.com/subject/{sid}/">
              <img src="https://img3.doubanio.com/view/photo/s_ratio_poster/public/p{sid}.jpg">
            </a></div>
            <li class="title"><em>电影 {sid} / Movie {sid}</em></li>
            <li class="intro">2020-01-01 / 演员 / 中国大陆 / 导演 / 2020-01-01 21:00 / 90分钟 / 剧情</li>
            <span class="rating{rating}-t"></span>
            <span class="date">2026-01-01</span>
            <span class="comment">{note}</span>
          </div>"""
        )
    link = ""
    if start + sync.PAGE < total:
        link = f'<span class="next"><a href="/people/policat/collect?start={start+sync.PAGE}&sort=time&mode=grid&filter=all&type=all">后页</a></span>'
    return f"""
      <h1>policat様看过的影视({total})</h1><a href="/people/policat/collect">看过</a>
      <div class="grid-view">{"".join(rows)}</div>
      <div class="paginator"><span class="thispage" data-total-page="{(total+sync.PAGE-1)//sync.PAGE}">{start//sync.PAGE+1}</span>{link}</div>
      """.encode()


class SyncTest(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        self.tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.dest = self.tmp / "watched.json"
        stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
        stack.enter_context(patch.object(sync.time, "sleep"))
        self.get = stack.enter_context(patch.object(requests.Session, "get"))
        self.get.side_effect = self.serve
        self.ids = list(range(60, 0, -1))
        self.options = {}
        self.transform = lambda start, src: src
        self.assertTrue(self.run_sync(incremental=False))
        data = self.read()
        data["updated"] = "2026-01-01"
        self.dest.write_text(json.dumps(data), encoding="utf-8")
        self.before = self.dest.read_bytes()
        self.get.reset_mock()

    def read(self):
        return json.loads(self.dest.read_text(encoding="utf-8"))

    def serve(self, url, **kwargs):
        self.assertFalse(kwargs["allow_redirects"])
        start = int(parse_qs(urlsplit(url).query).get("start", [0])[0])
        src = self.transform(start, html(self.ids, start, **self.options))
        return Mock(content=src, status_code=200)

    def run_sync(self, *, incremental=True, cache=None):
        cache = cache or Path(tempfile.mkdtemp(dir=self.tmp))
        return sync.sync(cache, self.dest, incremental)

    def expect_rejected(self, exc=ValueError):
        with self.assertRaises(exc):
            self.run_sync()
        self.assertEqual(self.dest.read_bytes(), self.before)

    def test_no_change_preserves_file_and_date(self):
        self.assertFalse(self.run_sync())
        self.assertEqual(self.get.call_count, 2)
        self.assertEqual(self.dest.read_bytes(), self.before)
        self.transform = lambda i, s: s.replace(
            b"img3.doubanio.com", b"img9.doubanio.com"
        )
        self.assertFalse(self.run_sync(incremental=False))
        self.assertEqual(self.dest.read_bytes(), self.before)

    def test_add_and_edit_with_overlap(self):
        self.ids[:0] = [62, 61]
        self.options = {"ratings": {45: 5}, "notes": {60: "重看", 59: ""}}
        self.assertTrue(self.run_sync())
        self.assertEqual(self.get.call_count, 2)
        films = self.read()["films"]
        self.assertEqual([int(f["douban"]) for f in films], self.ids)
        self.assertEqual(films[17]["stars"], 5)
        self.assertEqual(films[2]["note"], "重看")
        self.assertEqual(films[3]["note"], "")
        self.assertEqual(films[0]["director"], "导演")

    def test_large_addition_waits_for_full_page_overlap(self):
        self.ids[:0] = range(80, 60, -1)
        self.assertTrue(self.run_sync())
        self.assertEqual(self.get.call_count, 3)
        self.assertEqual([int(f["douban"]) for f in self.read()["films"]], self.ids)

    def test_full_finds_edits_to_old_titles(self):
        self.options = {"ratings": {1: 2}}
        self.assertFalse(self.run_sync())
        self.assertTrue(self.run_sync(incremental=False))
        self.assertEqual(self.read()["films"][-1]["stars"], 2)

    def test_decrease_reconciles_every_page(self):
        self.ids.remove(9)
        self.assertTrue(self.run_sync())
        self.assertEqual(self.get.call_count, 4)
        self.assertEqual(self.read()["total"], 59)
        self.assertNotIn("9", {f["douban"] for f in self.read()["films"]})

    def test_shifted_prefix_reconciles_instead_of_duplicating(self):
        self.ids.remove(7)
        self.ids.insert(0, 61)
        self.assertTrue(self.run_sync())
        self.assertEqual(self.get.call_count, 4)
        self.assertEqual([int(f["douban"]) for f in self.read()["films"]], self.ids)

    def test_hidden_entry_verified_and_gap_retained(self):
        self.options = {"missing": {55}}
        self.assertTrue(self.run_sync())
        self.assertEqual(self.get.call_count, 5)
        self.assertEqual(self.read()["total"], 60)
        self.assertEqual(len(self.read()["films"]), 59)
        self.options = {}
        self.assertTrue(self.run_sync())
        self.assertEqual(len(self.read()["films"]), 60)

    def test_short_page_must_be_confirmed(self):
        self.options = {"missing": {55}}
        self.transform = lambda i, s: (
            html(self.ids, i) if self.get.call_count > 4 else s
        )
        self.expect_rejected()

    def test_unsafe_changes_leave_original_in_place(self):
        for transform in (
            lambda s: b"<h1>Login required</h1>",
            lambda s: s.replace(b"/people/policat", b"/people/other"),
            lambda s: s.replace(b"start=30", b"start=45"),
            lambda s: s.replace(b"(60)", b"(59)"),
            lambda s: s.replace(b"2026-01-01", b"2026-01-02", 1),
            lambda s: s.replace(b"2026-01-01", b"2026-02-31", 1),
            lambda s: s.replace(b"rating4-t", b"rating9-t", 1),
            lambda s: s.replace(b"rating4-t", b"unknown"),
            lambda s: s.replace(b'class="comment"', b'class="unknown"'),
            lambda s: s.replace(b"/subject/45/", b"/subject/60/"),
            lambda s: s.replace(b'class="intro"', b'class="unknown"', 1),
        ):
            with self.subTest(transform=transform):
                self.transform = lambda i, s: transform(s) if i == 15 else s
                self.expect_rejected()

    def test_unexpected_large_removal(self):
        self.ids = self.ids[:15]
        self.expect_rejected()

    def test_no_retry_for_rate_limit_or_redirect(self):
        blocked = requests.Response()
        blocked.status_code = 429
        self.get.side_effect = [blocked]
        self.expect_rejected(requests.HTTPError)
        self.assertEqual(self.get.call_count, 1)
        self.get.side_effect = [Mock(status_code=302)]
        self.expect_rejected()
        self.assertEqual(self.get.call_count, 2)

    def test_network_error_resumes_from_validated_cache(self):
        cache = self.tmp / "cache"
        self.get.side_effect = [Mock(content=html(self.ids, 0), status_code=200)] + [
            requests.Timeout()
        ] * 3
        with self.assertRaises(requests.Timeout):
            self.run_sync(cache=cache)
        self.assertEqual(self.dest.read_bytes(), self.before)
        self.assertEqual([p.name for p in cache.iterdir()], ["0.html"])
        self.get.reset_mock()
        self.get.side_effect = self.serve
        self.assertFalse(self.run_sync(cache=cache))
        self.assertEqual(self.get.call_count, 1)


if __name__ == "__main__":
    unittest.main()
