"""仅在临时目录内演练，既不连接外部服务，也不改动工作数据库。"""

import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier

import engine

KITCHEN, ESTATE, TRAVEL = engine.DEPTS
HR = engine.HR


class SharedWorkers(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = str(Path(directory.name) / "test.sqlite")
        engine.init(self.path)
        self.tomorrow = self.state()["tomorrow"]

    def request(self, op, role=KITCHEN, **data):
        return engine.call(self.path, dict(op=op, role=role, **data))

    def state(self):
        return self.request("state")

    def reject(self, op, role=KITCHEN, **data):
        before = self.state()
        with self.assertRaises(engine.Problem):
            self.request(op, role, **data)
        after = self.state()
        for key in ("rev", "workers", "slots", "assignments", "needs", "logs"):
            self.assertEqual(after[key], before[key], key)

    def need(self, role=KITCHEN, **kwargs):
        data = dict(site="配送站", job="分拣", date=self.tomorrow,
                    start="05:00", end="11:00", qty=1, cap=15, market=18)
        data.update(kwargs)
        return self.request("need", role, **data)["id"]

    def entries(self, nid=1):
        return [a for a in self.state()["assignments"] if a["nid"] == nid]

    def invite(self, wids):
        self.request("invite", nid=1, wids=wids)
        return [a for a in self.entries() if a["stage"] == "待确认"]

    def schedule(self, wids):
        pending = self.invite(wids)
        for dept in (ESTATE, TRAVEL):
            ids = [a["id"] for a in pending if a["owner"] == dept]
            if ids:
                self.request("decide", dept, ids=ids, approve=True, consent=True)
        return [a["id"] for a in pending]

    def test_install_is_idempotent_and_keeps_unrelated_db_intact(self):
        nid = self.need()
        before = self.state()
        engine.init(self.path)
        self.assertEqual(nid, self.state()["needs"][0]["id"])
        self.assertEqual(before["logs"], self.state()["logs"])
        other = Path(self.path).with_name("other.sqlite")
        with closing(sqlite3.connect(other)) as db:
            db.execute("CREATE TABLE original(id INTEGER)")
            with self.assertRaises(engine.Problem):
                engine.init(str(other))
            self.assertEqual(db.execute("SELECT name FROM sqlite_master").fetchall(), [("original",)])

    def test_recommendation_and_sort_order(self):
        state = self.state()
        json.dumps(state, ensure_ascii=False, allow_nan=False)
        self.assertEqual(1, state["needs"][0]["id"])
        result = self.request("match", nid=1)
        self.assertEqual((10, 900, 180), tuple(result[k] for k in ("gap", "estimate", "saving")))
        pool = result["candidates"]
        ids = {c["wid"] for c in pool if c["selected"]}
        self.assertEqual(ids, {1, 2, 3, 4, 5, 6, 13, 14, 15, 16})
        self.assertTrue(all(c["eligible"] == c["selected"] for c in pool))
        self.assertTrue(all(c["reason"] and c["wid"] <= 24 for c in pool))
        sorted_keys = [(c["hours"], c["wid"]) for c in pool if c["eligible"]]
        self.assertEqual(sorted_keys, sorted(sorted_keys))
        self.assertEqual(dict((c["wid"], c["hours"]) for c in pool)[1], 10.5)
        for wid, part in [(7, "培训"), (8, "预算"), (9, "自用"), (10, "覆盖"), (11, "技能"), (24, "停用")]:
            self.assertIn(part, next(c["reason"] for c in pool if c["wid"] == wid))
        low_market = self.need(market=12, cap=18)
        m = self.request("match", nid=low_market)
        self.assertEqual((90, -18), (m["estimate"], m["saving"]))

    def test_full_roadshow_with_two_approvers_and_late_arrival(self):
        initial = self.state()["rev"]
        rec = self.request("match", nid=1)
        ids = self.schedule([c["wid"] for c in rec["candidates"] if c["selected"]])
        self.assertEqual(0, self.request("match", nid=1)["gap"])
        self.assertTrue(all(a["stage"] == "已排班" and a["cost"] == 0 for a in self.entries()))
        rows = [dict(id=i, start="05:00", end="11:00", absent=False, rest=0) for i in ids]
        rows[-1].update(start="05:30")
        self.reject("attendance", rows=rows)
        rows[-1].update(reason="迟到半小时")
        self.reject("attendance", ESTATE, rows=rows)
        self.request("attendance", rows=rows)
        closed = self.entries()
        self.assertEqual(3570, sum(a["minutes"] for a in closed))
        self.assertEqual(892.50, sum(a["cost"] for a in closed))
        reference = sum(engine.wage(1800, a["minutes"]) for a in closed) / 100
        self.assertEqual((1071, 178.50), (reference, reference - 892.5))
        self.reject("attendance", rows=rows)
        self.reject("cancel", ids=ids, reason="误操作")
        self.request("close", nid=1)
        self.reject("invite", nid=1, wids=[1])
        self.assertEqual(initial + 5, self.state()["rev"])

    def test_authority_consent_and_batch_atomicity(self):
        self.reject("invite", HR, nid=1, wids=[1])
        self.reject("invite", ESTATE, nid=1, wids=[1])
        self.reject("close", TRAVEL, nid=1)
        for ids in ([1, 1], [1, 7], [1, 25], [1, 9999]):
            self.reject("invite", nid=1, wids=ids)
        rows = self.invite([1, 13])
        ids = {a["owner"]: a["id"] for a in rows}
        data = dict(ids=[ids[ESTATE]], approve=True, consent=True)
        self.reject("close", nid=1)
        self.reject("decide", **data)
        self.reject("decide", HR, **data)
        self.reject("decide", ESTATE, **dict(data, consent=False))
        self.reject("decide", ESTATE, **dict(data, consent=1))
        self.reject("decide", ESTATE, **dict(data, ids=list(ids.values())))
        self.reject("decide", ESTATE, ids=data["ids"], approve=False, reason=" ")
        self.request("decide", ESTATE, **data)
        self.request("decide", TRAVEL, ids=[ids[TRAVEL]], approve=False, reason="本人另有安排")
        self.assertEqual(9, self.request("match", nid=1)["gap"])
        self.reject("invite", nid=1, wids=[13])
        new = self.invite([14])
        self.reject("cancel", TRAVEL, ids=[new[0]["id"]], reason="调整")
        self.request("cancel", ids=[new[0]["id"], ids[ESTATE]], reason="临时调整")
        self.assertEqual(10, self.request("match", nid=1)["gap"])
        self.assertEqual(2, len(self.invite([1, 14])))

    def test_no_show_or_declined_cannot_backfill_own_vacancy(self):
        self.schedule([1, 2, 3, 4, 5, 6, 14, 15, 16])
        first = next(a for a in self.entries() if a["wid"] == 1)
        declined = self.invite([13])[0]
        self.request("decide", TRAVEL, ids=[declined["id"]], approve=False, reason="本人不便")
        self.request("attendance", rows=[dict(id=first["id"], absent=True, reason="临时请假")])
        result = self.request("match", nid=1)
        self.assertEqual((2, 0, 0), (result["gap"], result["estimate"], result["saving"]))
        self.assertFalse(any(c["selected"] for c in result["candidates"]))
        for wid, status, reason in [(1, "未到岗", "临时请假"), (13, "已退回", "本人不便")]:
            c = next(c for c in result["candidates"] if c["wid"] == wid)
            self.assertFalse(c["eligible"])
            self.assertIn("本单" + status, c["reason"])
            self.assertIn(reason, c["reason"])
            self.reject("invite", nid=1, wids=[wid])
        other = self.need(qty=2)
        pool = self.request("match", nid=other)["candidates"]
        self.assertEqual({1, 13}, {c["wid"] for c in pool if c["selected"]})
        self.request("invite", nid=other, wids=[1, 13])

    def test_overlap_lock_but_adjacent_shift_free(self):
        first = self.need(start="05:00", end="08:00")
        conflict = self.need(TRAVEL, start="07:59", end="09:00")
        next_shift = self.need(TRAVEL, start="08:00", end="11:00")
        self.request("invite", nid=first, wids=[1])
        self.reject("invite", TRAVEL, nid=conflict, wids=[1])
        self.request("invite", TRAVEL, nid=next_shift, wids=[1])
        sid = next(s["id"] for s in self.state()["slots"] if s["wid"] == 1
                   and s["date"] == self.tomorrow and s["kind"] == "共享")
        self.reject("unslot", ESTATE, id=sid)
        self.reject("active", HR, wid=1, active=False)
        ident = self.entries(first)[0]["id"]
        self.request("decide", ESTATE, ids=[ident], approve=True, consent=True)
        self.request("attendance", rows=[dict(id=ident, start="05:00", end="08:00", rest=10)])
        self.reject("invite", nid=first, wids=[1])
        other = self.need(start="05:00", end="07:59")
        self.reject("invite", nid=other, wids=[1])

    def test_no_show_and_break_accounting(self):
        ids = self.schedule([1, 2])
        self.reject("attendance", rows=[dict(id=ids[0], absent=True)])
        for bad in (dict(rest=360), dict(rest=-1), dict(rest=True), dict(start="04:59", reason="提前"),
                    dict(end="11:01", reason="延后"), dict(start="bad")):
            row = dict(id=ids[0], start="05:00", end="11:00")
            row.update(bad)
            self.reject("attendance", rows=[row])
        self.request("attendance", rows=[dict(id=ids[0], absent=True, reason="未到岗"),
                                         dict(id=ids[1], start="05:00", end="11:00", rest=17)])
        absent, present = sorted(self.entries(), key=lambda a: a["minutes"])
        self.assertEqual(("未到岗", 0, ""), (absent["stage"], absent["cost"], absent["actual_start"]))
        self.assertEqual((343, 85.75), (present["minutes"], present["cost"]))
        self.assertEqual(9, self.request("match", nid=1)["gap"])

    def test_hr_profile_slots_and_rounding(self):
        data = dict(code="tmp-01", name="新师傅", trained=False, dept=ESTATE, skills=["分拣"], rate=15.30)
        self.reject("worker", **data)
        self.reject("worker", HR, **dict(data, rate=0.005))
        wid = self.request("worker", HR, **data)["id"]
        self.reject("worker", HR, **dict(data, code="TMP-01"))
        self.request("active", HR, wid=wid, active=False)
        slot = dict(wids=[wid], date=self.tomorrow, start="05:00", end="11:00", kind="共享")
        self.reject("slot", ESTATE, **slot)
        self.request("active", HR, wid=wid, active=True)
        self.reject("slot", **slot)
        self.reject("slot", ESTATE, **dict(slot, wids=[wid, 1]))
        sid = self.request("slot", ESTATE, **slot)["id"]
        self.reject("slot", ESTATE, **dict(slot, kind="自用"))
        self.reject("active", HR, wid=wid, active=False)
        self.reject("unslot", TRAVEL, id=sid)
        self.request("unslot", ESTATE, id=sid)
        new_sid = self.request("slot", ESTATE, **slot)["id"]
        self.assertGreater(new_sid, sid)
        self.reject("unslot", ESTATE, id=sid)
        nid = self.need(cap=16, start="05:00", end="06:01")
        self.reject("invite", nid=nid, wids=[wid])
        self.reject("train", ESTATE, wid=wid)
        self.request("train", HR, wid=wid)
        self.request("invite", nid=nid, wids=[wid])
        ident = self.entries(nid)[0]["id"]
        self.request("decide", ESTATE, ids=[ident], approve=True, consent=True)
        self.request("attendance", rows=[dict(id=ident, start="05:00", end="06:01")])
        self.assertEqual(15.56, self.entries(nid)[0]["cost"])

    def test_malformed_input(self):
        for data in (None, {}, {"op": "state", "role": "游客"}, {"op": "reset", "role": HR}):
            with self.assertRaises(engine.Problem):
                engine.call(self.path, data)
        self.reject("match", nid=True)
        self.reject("invite", nid=1, wids=[True])
        self.reject("attendance", rows=[1])
        self.reject("invite", nid=1, wids=[])
        for bad in (dict(date="2027-02-29"), dict(end="05:00"), dict(end="24:00"), dict(cap=0),
                    dict(qty=True), dict(job="其他"), dict(start="5:00"), dict(site=" "), dict(market="NaN")):
            with self.assertRaises(engine.Problem):
                self.need(**bad)

    def test_concurrent_competing_invites_and_confirmations(self):
        def race(fn):
            barrier = Barrier(2)

            def attempt(i):
                barrier.wait(timeout=8)
                try:
                    fn(i)
                    return True
                except engine.Problem:
                    return False

            with ThreadPoolExecutor(max_workers=2) as pool:
                self.assertEqual(1, sum(pool.map(attempt, [1, 2])))

        nid = self.need()
        race(lambda i: self.request("invite", nid=nid, wids=[i]))
        ident = self.entries(nid)[0]["id"]
        race(lambda _: self.request("decide", ESTATE, ids=[ident], approve=True, consent=True))
        row = dict(id=ident, start="05:00", end="11:00")
        race(lambda _: self.request("attendance", rows=[row]))
        self.assertEqual([90], [a["cost"] for a in self.entries(nid)])
        rivals = [self.need(), self.need(TRAVEL)]
        race(lambda i: self.request("invite", (KITCHEN, TRAVEL)[i-1], nid=rivals[i-1], wids=[3]))
        self.assertEqual(1, sum(len(self.entries(n)) for n in rivals))


if __name__ == "__main__":
    unittest.main()
