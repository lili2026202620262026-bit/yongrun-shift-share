"""综合工时岗位单独记账。所有计算精确到分钟，预警阈值仅为演练参数。"""

import re
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta


DEPTS = ("永润智配", "永联物业", "永联文旅")
HR = "集团人事"
LIMITS = {7: 360, 14: 720, 28: 1440}


def _db(path):
    db = sqlite3.connect(path, timeout=8)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def init(path):
    with closing(_db(path)) as db, db:
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS b_rev (id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS b_people (
                id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL, dept TEXT NOT NULL, job TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS b_entries (
                id INTEGER PRIMARY KEY, pid INTEGER NOT NULL REFERENCES b_people,
                kind TEXT NOT NULL CHECK (kind IN ('加班','调休')),
                day TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
                minutes INTEGER NOT NULL CHECK (minutes > 0),
                reason TEXT NOT NULL, author TEXT NOT NULL, filed TEXT NOT NULL,
                status TEXT NOT NULL CHECK (status IN ('待复核','已通过','已退回','已撤回')),
                reviewer TEXT, reviewed TEXT, comment TEXT
            );
            CREATE INDEX IF NOT EXISTS b_overlap ON b_entries(pid,day,status,start,end);
        """)
        if db.execute("SELECT 1 FROM b_rev").fetchone():
            return
        db.execute("INSERT INTO b_rev VALUES (1,1)")
        _examples(db)


def _examples(db):
    today = date.today()
    for pid, (name, job) in enumerate((
        ("周师傅", "配送调度"), ("田师傅", "食堂领班"), ("高师傅", "仓储调度"),
        ("沈师傅", "设施巡检"), ("俞师傅", "保洁领班"), ("方师傅", "车场调度"),
        ("冯师傅", "演出统筹"), ("吴师傅", "游客接待"), ("王师傅", "现场调度"),
    ), 1):
        db.execute("INSERT INTO b_people VALUES (?,?,?,?,?)",
                   (pid, f"ZH{pid:03}", name, DEPTS[(pid-1)//3], job))

    def example(pid, ago, start, end, note, kind="加班", pending=False):
        day = (today - timedelta(days=ago)).isoformat()
        filed = (day + " " + end if kind == "加班" else
                 (today - timedelta(days=ago+1)).isoformat() + " 07:20")
        reviewed = day + " 21:20" if kind == "加班" else filed[:10] + " 08:35"
        db.execute("""INSERT INTO b_entries
            (pid,kind,day,start,end,minutes,reason,author,filed,status,reviewer,reviewed,comment)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (pid, kind, day, start, end, _minutes(end)-_minutes(start), note, DEPTS[(pid-1)//3],
             filed, "待复核" if pending else "已通过", None if pending else HR,
             None if pending else reviewed, None if pending else "已核对班次记录"))

    example(1, 17, "17:30", "20:00", "晚班交接")
    example(1, 10, "10:00", "11:00", "错峰补休", "调休")
    example(1, 6, "17:30", "19:00", "订单改线")
    example(1, 4, "18:00", "20:15", "配送高峰延时")
    example(1, 2, "17:00", "18:45", "临时增派车辆")
    example(2, 5, "17:15", "20:45", "接待加餐")
    example(2, 2, "17:00", "19:50", "晚餐增量")
    for pid, note in enumerate(("加急理货", "夜间巡检", "活动清场", "车场疏导", "加场彩排", "接待延时", "活动收尾"), 3):
        example(pid, 12, "18:00", "19:15", note)
        example(pid, 3, "17:40", "19:20", note)
    example(5, -1, "09:15", "10:00", "周末保障后补休", "调休", True)
    example(1, 1, "17:00", "17:45", "临时加开配送路线", pending=True)


def _minutes(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value):
        raise ValueError("请按 HH:MM 输入有效时间")
    return int(value[:2])*60 + int(value[3:])


def _id(p):
    key = p.get("id")
    if type(key) is not int or not 0 < key < 2**63:
        raise ValueError("记录编号无效")
    return key


def _note(raw, required=True):
    if not isinstance(raw, str) or len(raw.strip()) > 120 or "\x00" in raw:
        raise ValueError("说明限 120 字")
    if required and not raw.strip():
        raise ValueError("请填写说明")
    return raw.strip()


def _submit(db, p, role, today, now):
    pid = _id(p)
    if not db.execute("SELECT 1 FROM b_people WHERE id=? AND dept=?", (pid, role)).fetchone():
        raise ValueError("仅班组负责人可为本部门综合岗人员登记")
    kind, day = p.get("kind"), p.get("day")
    if kind not in ("加班", "调休"):
        raise ValueError("请选择加班或调休")
    try:
        when = date.fromisoformat(day)
    except (ValueError, TypeError):
        raise ValueError("日期无效") from None
    if when.isoformat() != day:
        raise ValueError("请按 YYYY-MM-DD 填写日期")
    if kind == "加班" and when > today:
        raise ValueError("只能登记今天及以前的加班")
    start, end = p.get("start"), p.get("end")
    minutes = _minutes(end) - _minutes(start)
    if minutes <= 0:
        raise ValueError("请确保结束时间晚于开始时间，仅支持同日时段")
    reason = _note(p.get("reason", ""))
    if db.execute("""SELECT 1 FROM b_entries WHERE pid=? AND day=?
                      AND status IN ('待复核','已通过') AND start<? AND end>?""",
                  (pid, day, end, start)).fetchone():
        raise ValueError("时段与已有记录重叠，请核对加班和调休")
    if kind == "调休":
        # 待复核调休先占余额，待复核加班不计入。补录早期调休也不能挤占后续已预约的时长。
        changes = [(r["day"], r["end"], r["minutes"] if r["kind"] == "加班" else -r["minutes"])
                   for r in db.execute("""SELECT day,end,kind,minutes FROM b_entries WHERE pid=?
                       AND (status='已通过' OR (kind='调休' AND status='待复核'))""", (pid,))]
        changes.append((day, end, -minutes))
        net = 0
        for _, _, delta in sorted(changes):
            net += delta
            if net < 0:
                raise ValueError("调休时长超出该时点可用余额，已预留的时段也会占用余额")
    return db.execute("""INSERT INTO b_entries
                (pid,kind,day,start,end,minutes,reason,author,filed,status)
                VALUES(?,?,?,?,?,?,?,?,?,'待复核')""",
            (pid, kind, day, start, end, minutes, reason, role, now)).lastrowid


def _decide(db, p, role, now):
    eid = _id(p)
    row = db.execute("SELECT status,author FROM b_entries WHERE id=?", (eid,)).fetchone()
    if not row or row["status"] != "待复核":
        raise ValueError("记录不存在或已处理，请刷新")
    if p["op"] == "b_cancel":
        if row["author"] != role:
            raise ValueError("仅提交部门可撤回")
        status, note = "已撤回", "提交部门撤回"
    else:
        if role != HR or type(p.get("approve")) is not bool:
            raise ValueError("请由集团人事选择复核结果")
        status = "已通过" if p["approve"] else "已退回"
        note = _note(p.get("comment", ""), not p["approve"])
    db.execute("""UPDATE b_entries SET status=?,reviewer=?,reviewed=?,comment=? WHERE id=?""",
               (status, role, now, note, eid))
    return eid


def _state(db, role, days, today, rev):
    if type(days) is not int or days not in LIMITS:
        raise ValueError("请选择支持的预警周期")
    start = (today - timedelta(days=days-1)).isoformat()
    people = {
        r["id"]: dict(r, overtime=0, used=0, reserved=0, period=0, pending=0)
        for r in db.execute("SELECT * FROM b_people WHERE ?=? OR dept=? ORDER BY id", (role, HR, role))
    }
    rows = []
    for r in db.execute("""SELECT e.* FROM b_entries e JOIN b_people b ON e.pid=b.id
        WHERE ?=? OR b.dept=? ORDER BY (status='待复核') DESC, e.id DESC""", (role, HR, role)):
        rows.append(dict(r))
        person = people[r["pid"]]
        if r["status"] == "待复核":
            person["pending"] += 1
            if r["kind"] == "调休":
                person["reserved"] += r["minutes"]
        elif r["status"] == "已通过":
            if r["kind"] == "加班":
                person["overtime"] += r["minutes"]
                if start <= r["day"] <= today.isoformat():
                    person["period"] += r["minutes"]
            else:
                person["used"] += r["minutes"]
    for person in people.values():
        person["available"] = person["overtime"] - person["used"] - person["reserved"]
        person["alert"] = person["period"] >= LIMITS[days]
    return dict(rev=rev, today=today.isoformat(), tomorrow=(today+timedelta(days=1)).isoformat(),
                days=days, start=start, limit=LIMITS[days], people=list(people.values()), rows=rows)


def call(path, payload):
    role, op = payload.get("role"), payload.get("op")
    if role not in (*DEPTS, HR):
        raise ValueError("岗位无效")
    with closing(_db(path)) as db, db:
        # 检查重叠、预留和落账共用一把写锁，避免不同终端同时占用同一笔余额。
        db.execute("BEGIN" if op in ("b_revision", "b_state") else "BEGIN IMMEDIATE")
        rev = db.execute("SELECT rev FROM b_rev WHERE id=1").fetchone()[0]
        if op == "b_revision":
            return dict(rev=rev)
        today = date.today()
        if op == "b_state":
            return _state(db, role, payload.get("days", 7), today, rev)
        now = datetime.now().isoformat(" ", "seconds")
        if op == "b_submit":
            eid = _submit(db, payload, role, today, now)
        elif op in ("b_review", "b_cancel"):
            eid = _decide(db, payload, role, now)
        else:
            raise ValueError("未知的综合工时操作")
        db.execute("UPDATE b_rev SET rev=rev+1")
        return dict(id=eid, rev=rev+1)
