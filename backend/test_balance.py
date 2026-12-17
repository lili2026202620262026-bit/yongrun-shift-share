"""综合工时验收。所有写入仅在临时数据库。"""
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Barrier

import balance


A, B, C = balance.DEPTS
HR = balance.HR


class BalanceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, "test.db")
        balance.init(self.path)
        self.today = date.today().isoformat()
        self.tomorrow = (date.today() + timedelta(days=1)).isoformat()

    def call(self, op="b_state", role=A, **kw):
        return balance.call(self.path, dict(op=op, role=role, **kw))

    def submit(self, **kw):
        payload = dict(id=3, kind="调休", day=self.tomorrow,
                       start="09:00", end="10:15", reason="错峰补休")
        payload.update(kw)
        return self.call("b_submit", **payload)["id"]

    def person(self, pid=3, **kw):
        return next(p for p in self.call(**kw)["people"] if p["id"] == pid)

    def test_scenario_periods_and_persistence(self):
        row = self.call()["rows"][0]
        self.assertEqual((row["pid"], row["minutes"], row["status"]), (1, 45, "待复核"))
        p = self.person(1)
        self.assertEqual((p["period"], p["available"], p["alert"]), (330, 420, False))
        self.assertEqual(self.person(1, days=28)["period"], 480)
        self.call("b_review", HR, id=row["id"], approve=True)
        balance.init(self.path)
        p = self.person(1)
        self.assertEqual((p["period"], p["available"], p["alert"]), (375, 465, True))
        self.assertFalse(self.person(1, days=14)["alert"])
        for days in (0, 1, 8, "7", True):
            with self.assertRaises(ValueError):
                self.call(days=days)
        with self.assertRaises(ValueError):
            self.call("b_review", HR, id=row["id"], approve=True)
        self.assertEqual(self.call("b_revision")["rev"], 2)

    def test_department_scope_and_approval(self):
        state = self.call(role=B)
        self.assertTrue(all(p["dept"] == B for p in state["people"]))
        self.assertTrue(all(r["author"] == B for r in state["rows"]))
        self.assertEqual(len(self.call(role=HR)["people"]), 9)
        eid = self.submit()
        for foreign in [B, C, HR, "访客"]:
            with self.assertRaises(ValueError):
                self.submit(role=foreign, start="10:15", end="10:25")
            with self.assertRaises(ValueError):
                self.call("b_cancel", foreign, id=eid)
        for dept in balance.DEPTS:
            with self.assertRaises(ValueError):
                self.call("b_review", dept, approve=True, id=eid)
        for approve in [False, "true", 1, None]:
            with self.assertRaises(ValueError):
                self.call("b_review", HR, approve=approve, id=eid, comment=" ")
        self.assertEqual(self.call("b_revision")["rev"], 2)
        self.call("b_cancel", id=eid)
        self.assertEqual(self.person()["available"], 175)

    def test_leave_reserved_released_and_committed(self):
        first = self.submit()
        self.assertEqual(self.person()["reserved"], 75)
        self.assertEqual(self.person()["available"], 100)
        self.call("b_review", HR, id=first, approve=False, comment="请安排交接")
        self.assertEqual(self.person()["available"], 175)
        second = self.submit()
        self.call("b_review", HR, id=second, approve=True)
        p = self.person()
        self.assertEqual((p["used"], p["reserved"], p["available"], p["period"]), (75, 0, 100, 100))
        with self.assertRaisesRegex(ValueError, "重叠"):
            self.submit(start="10:14", end="10:20")
        self.submit(start="10:15", end="11:55")  # 相邻允许，恰好用尽
        self.assertEqual(self.person()["available"], 0)
        with self.assertRaisesRegex(ValueError, "余额"):
            self.submit(start="11:55", end="11:56")

    def test_overlap_and_backdating(self):
        eid = self.submit(day=self.today, kind="加班", start="13:03", end="13:40")
        with self.assertRaisesRegex(ValueError, "重叠"):
            self.submit(day=self.today, start="13:00", end="13:05")
        with self.assertRaisesRegex(ValueError, "余额"):
            self.submit(day=(date.today()-timedelta(days=15)).isoformat())
        with self.assertRaisesRegex(ValueError, "余额"):
            self.submit(end="12:00")  # 尚未通过的加班不能用来抵扣
        self.call("b_review", HR, id=eid, approve=True)
        self.submit(end="12:00")
        self.assertEqual(self.person()["available"], 32)

    def test_bad_input(self):
        for patch in [dict(id=True), dict(id=2**63), dict(day="2026-02-30"),
                      dict(kind="其他"), dict(kind="加班"), dict(reason=" "),
                      dict(reason="长"*121), dict(start="24:00"), dict(end="10:60"),
                      dict(start=9), dict(end="09:00"), dict(end="08:59")]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.submit(**patch)
        self.assertEqual(self.call("b_revision")["rev"], 1)

    def test_simultaneous_reservations_and_reviews(self):
        sync = Barrier(2)

        def attempt(times):
            sync.wait(timeout=3)
            try:
                return self.submit(start=times[0], end=times[1])
            except ValueError as exc:
                self.assertIn("余额", str(exc))
                return None

        def approve(eid):
            sync.wait(timeout=3)
            try:
                self.call("b_review", HR, id=eid, approve=True)
                return True
            except ValueError as exc:
                self.assertIn("已处理", str(exc))
                return False

        with ThreadPoolExecutor(max_workers=2) as pool:
            ids = list(pool.map(attempt, [("09:00","11:00"),("13:00","15:00")]))
            self.assertEqual(ids.count(None), 1)
            winner = next(i for i in ids if i is not None)
            self.assertEqual(sum(pool.map(approve, [winner,winner])), 1)
        self.assertEqual(self.call("b_revision")["rev"], 3)
        self.assertEqual(self.person()["available"], 55)


if __name__ == "__main__":
    unittest.main()
