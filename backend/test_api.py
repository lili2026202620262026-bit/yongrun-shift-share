"""Use synthetic descriptions only. No network, private records or user accounts."""
import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

import api
from assistant_local import classify, draft


class LocalDraftTest(unittest.TestCase):
    def test_work_phrases_without_job_names(self):
        examples = {
            "把蔬菜按订单分筐": "分拣", "午餐到窗口打饭": "分餐",
            "用拖把拖地擦桌子": "保洁", "把箱子搬下车": "搬运",
            "跟车给食堂送货": "配送", "帮忙洗菜削皮": "帮厨",
        }
        for phrase, job in examples.items():
            with self.subTest(phrase=phrase):
                self.assertNotIn(job, phrase)
                self.assertEqual(classify(phrase)[0], job)

    def test_unclear_and_mixed_prompts_require_confirmation(self):
        for text in ["明天还少人", "其他工作", "要保洁和搬运"]:
            self.assertEqual(draft(text)["job"], "")
        self.assertIsNone(draft("明早按单拣货")["market"])
        with self.assertRaises(ValueError):
            draft(" ")

    def test_morning_and_half_hours(self):
        row = draft("明天中央厨房5点到11点需要10人按订单把菜分筐，预算15元，临招18元")
        self.assertEqual(row["date"], (date.today()+timedelta(days=1)).isoformat())
        self.assertEqual((row["site"],row["job"],row["qty"]), ("中央厨房","分拣",10))
        self.assertEqual((row["start"],row["end"],row["cap"],row["market"]),
                         ("05:00","11:00",15,18))
        row = draft("2027-01-08 下午1点半到5点半打扫公共区域 预算15.5元")
        self.assertEqual((row["date"],row["start"],row["end"],row["cap"]),
                         ("2027-01-08","13:30","17:30",15.5))
        self.assertEqual(draft("23:00-27:00配送")["start"], "")

    def test_api_routing_and_read_only_draft(self):
        with tempfile.TemporaryDirectory() as temp:
            path = str(Path(temp) / "demo.sqlite")
            api.init(path)
            def send(op, role="永润智配", **data):
                raw = json.dumps(dict(op=op, role=role, **data))
                return json.loads(api.request(path,raw))
            state = send("state")["data"]
            self.assertFalse(send("state",role="访客")["ok"])
            self.assertFalse(send("b_state",role="访客")["ok"])
            self.assertFalse(send("unknown")["ok"])
            self.assertEqual(send("b_revision")["data"]["rev"],state["balance_rev"])
            self.assertTrue(send("draft",text="明早分拣三人")["ok"])
            self.assertEqual(send("state")["data"],state)


if __name__ == "__main__":
    unittest.main()
