"""集团内部钟点工调配演练。HTTP 与浏览器内的 Worker 调用相同的事务入口。"""

import json
import re
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta

DEPTS = ("永润智配", "永联物业", "永联文旅")
HR = "集团人事"
JOBS = ("分拣", "分餐", "保洁", "搬运", "配送", "帮厨")
BUSY = ("待确认", "已排班", "已核时")
SCHEMA = """
CREATE TABLE workers (
 id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, dept TEXT NOT NULL,
 rate INTEGER NOT NULL CHECK(rate>0), skills TEXT NOT NULL,
 trained INTEGER NOT NULL CHECK(trained IN (0,1)), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE slots (
 id INTEGER PRIMARY KEY AUTOINCREMENT, wid INTEGER NOT NULL REFERENCES workers,
 date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL CHECK(end>start),
 kind TEXT NOT NULL CHECK(kind IN ('自用','共享'))
);
CREATE INDEX slots_by_worker ON slots(wid,date,start,end);
CREATE TABLE needs (
 id INTEGER PRIMARY KEY, dept TEXT NOT NULL, site TEXT NOT NULL, job TEXT NOT NULL,
 date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL CHECK(end>start),
 qty INTEGER NOT NULL CHECK(qty>0), cap INTEGER NOT NULL CHECK(cap>0), market INTEGER NOT NULL CHECK(market>0),
 note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '开放' CHECK(status IN ('开放','关闭')),
 published TEXT NOT NULL
);
CREATE TABLE assignments (
 id INTEGER PRIMARY KEY, nid INTEGER NOT NULL REFERENCES needs, wid INTEGER NOT NULL REFERENCES workers,
 owner TEXT NOT NULL, rate INTEGER NOT NULL CHECK(rate>0),
 stage TEXT NOT NULL CHECK(stage IN ('待确认','已排班','已退回','已撤回','未到岗','已核时')),
 actual_start TEXT NOT NULL DEFAULT '', actual_end TEXT NOT NULL DEFAULT '',
 rest INTEGER NOT NULL DEFAULT 0 CHECK(rest>=0), minutes INTEGER NOT NULL DEFAULT 0 CHECK(minutes>=0),
 cost INTEGER NOT NULL DEFAULT 0 CHECK(cost>=0), reason TEXT NOT NULL DEFAULT '', at TEXT NOT NULL
);
CREATE UNIQUE INDEX one_current_assignment ON assignments(nid,wid) WHERE stage IN ('待确认','已排班','已核时');
CREATE INDEX assignment_by_worker ON assignments(wid,stage);
CREATE TABLE logs (id INTEGER PRIMARY KEY, at TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL);
"""


class Problem(ValueError):
    """可直接反馈给演练人员的校验错误。"""


def _check(ok, reason):
    if not ok:
        raise Problem(reason)


def _db(path):
    db = sqlite3.connect(str(path), timeout=8)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def init(path):
    """初始化仅执行一次，生成虚构样例时以本地自然日为基准。"""
    from seed import populate

    with closing(_db(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version:
            _check(version == 1 and db.execute("PRAGMA application_id").fetchone()[0] == 0x59525031,
                   "请使用本项目的演练数据库")
            return
        _check(not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1").fetchone(),
               "已有其他数据，请指定新的演练数据库")
        for statement in SCHEMA.split(";"):
            if statement.strip():
                db.execute(statement)
        populate(db, datetime.now())
        db.execute("PRAGMA application_id=0x59525031")
        db.execute("PRAGMA user_version=1")


def _int(n, label, lo=1, hi=2**63-1):
    _check(type(n) is int and lo <= n <= hi, f"请检查{label}，需要有效整数")
    return n


def _bool(value, label):
    _check(type(value) is bool, f"请确认{label}")
    return value


def _text(data, key, label, limit=60, optional=False):
    value = data.get(key, "")
    _check(isinstance(value, str) and "\0" not in value, f"请检查{label}")
    value = value.strip()
    _check(optional or value, f"请填写{label}")
    _check(len(value) <= limit, f"{label}最多 {limit} 字")
    return value


def _price(value, label):
    """API 使用元，数据库仅存整数分。"""
    _check(type(value) in (int, float, str), f"请填写{label}")
    parts = re.fullmatch(r"([0-9]{1,5})(?:\.([0-9]{1,2}))?", str(value))
    _check(parts, f"{label}须为有效金额，最多两位小数")
    cents = int(parts[1]) * 100 + int((parts[2] or "").ljust(2, "0"))
    _check(cents > 0, f"{label}必须大于 0")
    return cents


def _date(value):
    _check(isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value),
           "日期格式应为 YYYY-MM-DD")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise Problem("请检查日历日期") from None
    return value


def _span(data):
    start, end = data.get("start"), data.get("end")
    for t in (start, end):
        _check(isinstance(t, str) and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", t),
               "时间格式应为 HH:MM")
    _check(start < end, "结束时间须晚于开始时间，跨天请分开登记")
    return start, end


def duration(start, end):
    return (int(end[:2]) - int(start[:2])) * 60 + int(end[3:]) - int(start[3:])


def wage(rate_cents, minutes):
    """一人一班的费用按实到净分钟计算，最后四舍五入至分。"""
    return (rate_cents * minutes + 30) // 60


def _group(values, label):
    _check(isinstance(values, list) and 1 <= len(values) <= 1000, f"请选择 1 至 1000 条{label}")
    for n in values:
        _int(n, label)
    _check(len(values) == len(set(values)), f"请勿重复提交同一{label}")
    return values


def _get(db, table, ident):
    # table 只使用引擎内部的固定表名。
    row = db.execute(f"SELECT * FROM {table} WHERE id=?", (_int(ident, "编号"),)).fetchone()
    _check(row, "未找到记录，请刷新后重试")
    return row


def _workers(db):
    for row in db.execute("SELECT * FROM workers ORDER BY id DESC"):
        yield dict(row, trained=bool(row["trained"]), active=bool(row["active"]),
                   skills=json.loads(row["skills"]))


def _state(db, today):
    def rows(table, money=(), order="id DESC"):
        result = []
        for row in db.execute(f"SELECT * FROM {table} ORDER BY {order}"):
            item = dict(row)
            item.pop("published", None)
            for key in money:
                item[key] /= 100
            result.append(item)
        return result

    logs = rows("logs")
    return dict(today=today.isoformat(), tomorrow=(today + timedelta(days=1)).isoformat(),
                depts=list(DEPTS), jobs=list(JOBS), rev=logs[0]["id"] if logs else 0, logs=logs,
                workers=[dict(w, rate=w["rate"]/100) for w in _workers(db)],
                slots=rows("slots"), needs=rows("needs", ("cap", "market"), "published DESC,id DESC"),
                assignments=rows("assignments", ("rate", "cost")))


def _overlap(a, b):
    # 左闭右开，两班首尾相接不冲突。
    return a["start"] < b["end"] and b["start"] < a["end"]


def _busy(db, day):
    rows = db.execute("""SELECT a.wid,a.stage,a.nid,n.start,n.end,n.dept FROM assignments a
        JOIN needs n ON n.id=a.nid WHERE n.date=? AND a.stage IN (?,?,?)""", (day, *BUSY))
    return list(rows)


def _exclusion(need, w, slots, held):
    if need["status"] != "开放":
        return "需求已关闭"
    if not w["active"]:
        return "人员已停用"
    if need["job"] not in w["skills"]:
        return f"未登记{need['job']}技能"
    if not w["trained"]:
        return "岗位培训未确认"
    if w["rate"] > need["cap"]:
        return f"约定 {w['rate']/100:g} 元/小时，超预算"
    for a in held:
        if _overlap(a, need):
            if a["nid"] == need["id"]:
                return f"本单{a['stage']}"
            return f"{a['dept']} {a['start']}–{a['end']} {a['stage']}"
    for s in slots:
        if s["kind"] == "自用" and _overlap(s, need):
            return f"自用冲突 {s['start']}–{s['end']}"
    shared = [s for s in slots if s["kind"] == "共享"]
    if not shared:
        return "当天未发布共享时段"
    if not any(s["start"] <= need["start"] and s["end"] >= need["end"] for s in shared):
        return "共享时段未覆盖全班"
    return ""


def _match(db, n, today):
    held = _busy(db, n["date"])
    taken = sum(a["nid"] == n["id"] for a in held)
    gap = max(0, n["qty"] - taken) if n["status"] == "开放" else 0
    mins = dict(db.execute("""SELECT a.wid,SUM(a.minutes) FROM assignments a
        JOIN needs n ON a.nid=n.id WHERE a.stage='已核时' AND n.date>=? AND n.date<? GROUP BY a.wid""",
                           ((today-timedelta(days=7)).isoformat(), today.isoformat())))
    slots_by, held_by = {}, {}
    for s in db.execute("SELECT * FROM slots WHERE date=? ORDER BY start", (n["date"],)):
        slots_by.setdefault(s["wid"], []).append(s)
    for a in held:
        held_by.setdefault(a["wid"], []).append(a)
    # 退回或未到岗释放名额，但不把同一个人再次推荐给本单。用人方主动撤回不受此限。
    skipped = {
        row["wid"]: f"本单{row['stage']}（{row['reason']}）"
        for row in db.execute("""SELECT wid,stage,reason FROM assignments
            WHERE nid=? AND stage IN ('未到岗','已退回') ORDER BY id""", (n["id"],))
    }
    graded = []
    for w in _workers(db):
        if w["dept"] == n["dept"]:
            continue
        wid = w["id"]
        why = skipped.get(wid) or _exclusion(n, w, slots_by.get(wid, ()), held_by.get(wid, ()))
        graded.append((bool(why), w["rate"], mins.get(wid, 0), w["code"], wid, why))
    length = duration(n["start"], n["end"])
    candidates = []
    estimate = saving = 0
    for index, (blocked, rate, worked, _, wid, why) in enumerate(sorted(graded)):
        selected = not blocked and index < gap
        if selected:
            cost = wage(rate, length)
            estimate += cost
            saving += wage(n["market"], length) - cost
        candidates.append(dict(wid=wid, eligible=not blocked, reason=why or "共享覆盖全班，岗位与预算相符",
                               selected=selected, hours=round(worked/60, 2)))
    return dict(candidates=candidates, gap=gap, estimate=estimate/100, saving=saving/100)


def _person(db, p, role, op, now):
    _check(role == HR, "仅集团人事可维护人员档案")
    if op == "worker":
        code = _text(p, "code", "工号", 24).upper()
        _check(re.fullmatch(r"[A-Z0-9_-]+", code), "工号仅允许英文字母、数字、短横线和下划线")
        _check(not db.execute("SELECT 1 FROM workers WHERE code=?", (code,)).fetchone(),
               "该工号已有档案，请先核对在册人员")
        name = _text(p, "name", "称谓", 30)
        _check(p.get("dept") in DEPTS, "请选择归属部门")
        skills = p.get("skills")
        _check(isinstance(skills, list) and 1 <= len(skills) <= len(JOBS)
               and all(v in JOBS for v in skills) and len(set(skills)) == len(skills), "请核对工种")
        rate = _price(p.get("rate"), "约定时薪")
        trained = _bool(p.get("trained"), "培训状态")
        wid = db.execute("INSERT INTO workers(code,name,dept,rate,skills,trained) VALUES(?,?,?,?,?,?)",
                         (code, name, p["dept"], rate, json.dumps(skills, ensure_ascii=False), trained)).lastrowid
        return wid, f"建立 {code} 的{p['dept']}档案，培训{'已确认' if trained else '待确认'}"

    w = _get(db, "workers", p.get("wid"))
    wid = w["id"]
    if op == "train":
        _check(not w["trained"], "已完成培训确认")
        db.execute("UPDATE workers SET trained=1 WHERE id=?", (wid,))
        return wid, f"{w['code']} 已确认培训，适用工种为{'、'.join(json.loads(w['skills']))}"
    active = _bool(p.get("active"), "启停状态")
    _check(active != w["active"], "启停状态未变化")
    if not active:
        _check(not db.execute("SELECT 1 FROM assignments WHERE wid=? AND stage IN ('待确认','已排班')",
                              (wid,)).fetchone(), "仍有未办结的调配单，不能停用")
        _check(not db.execute("SELECT 1 FROM slots WHERE wid=? AND date>=? AND (date>? OR end>?)",
                              (wid, now[:10], now[:10], now[11:16])).fetchone(), "请先处理未结束的共享或自用时段")
    db.execute("UPDATE workers SET active=? WHERE id=?", (active, wid))
    return wid, f"{'启用' if active else '停用'}人员 {w['code']}"


def _slot(db, p, role, op):
    if op == "unslot":
        s = _get(db, "slots", p.get("id"))
        w = _get(db, "workers", s["wid"])
        _check(w["dept"] == role, "仅归属部门可撤下时段")
        _check(not any(a["wid"] == s["wid"] and _overlap(a, s) for a in _busy(db, s["date"])),
               "已有调配占用，不能撤下这段时间")
        db.execute("DELETE FROM slots WHERE id=?", (s["id"],))
        return s["id"], f"撤下 {w['code']} 的{s['kind']}时段 {s['date']} {s['start']}–{s['end']}"
    wids = _group(p.get("wids"), "人员")
    day = _date(p.get("date"))
    start, end = _span(p)
    kind = p.get("kind")
    _check(kind in ("共享", "自用"), "请选择时段类型")
    codes = []
    for wid in wids:
        w = _get(db, "workers", wid)
        _check(w["dept"] == role, "只能安排归属本部门的人员")
        _check(w["active"], f"{w['code']} 已停用")
        _check(not db.execute("SELECT 1 FROM slots WHERE wid=? AND date=? AND start<? AND end>?",
                              (wid, day, end, start)).fetchone(), f"{w['code']} 的已有时段冲突，请先核对")
        sid = db.execute("INSERT INTO slots(wid,date,start,end,kind) VALUES(?,?,?,?,?)",
                         (wid, day, start, end, kind)).lastrowid
        codes.append(w["code"])
    return sid, f"新增{kind}时段 {day} {start}–{end}，{'、'.join(codes)}"


def _demand(db, p, role, op, now, today):
    if op == "need":
        site = _text(p, "site", "用工地点", 80)
        job = p.get("job")
        _check(job in JOBS, "请选择工种")
        day = _date(p.get("date"))
        start, end = _span(p)
        qty = _int(p.get("qty"), "人数", 1, 1000)
        cap, market = _price(p.get("cap"), "预算时薪"), _price(p.get("market"), "临招对照价")
        note = _text(p, "note", "备注", 300, True)
        nid = db.execute("""INSERT INTO needs(dept,site,job,date,start,end,qty,cap,market,note,published)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (role, site, job, day, start, end, qty, cap, market, note, now)).lastrowid
        return nid, f"发布 #{nid} {site} {job} {qty} 人，{day} {start}–{end}"

    n = _get(db, "needs", p.get("nid"))
    nid = n["id"]
    _check(n["dept"] == role, "仅用人部门可操作此需求")
    _check(n["status"] == "开放", "需求已关闭")
    if op == "close":
        _check(not db.execute("SELECT 1 FROM assignments WHERE nid=? AND stage IN ('待确认','已排班')",
                              (nid,)).fetchone(), "仍有待确认或已排班人员，不能关单")
        db.execute("UPDATE needs SET status='关闭' WHERE id=?", (nid,))
        return nid, f"关闭需求 #{nid} {n['site']} {n['job']}"

    wids = _group(p.get("wids"), "人员")
    # 事务内按数据库现状复核候选、重算缺口，不能信任前端缓存的时薪或余量。
    match = _match(db, n, today)
    _check(len(wids) <= match["gap"], f"剩余缺口 {match['gap']} 人，请刷新后重选")
    choices = {c["wid"]: c for c in match["candidates"]}
    codes = []
    for wid in wids:
        w = _get(db, "workers", wid)
        _check(wid in choices, "本部门人员请登记自用排班")
        c = choices[wid]
        _check(c["eligible"], f"{w['code']} 无法调配，{c['reason']}")
        db.execute("""INSERT INTO assignments(nid,wid,owner,rate,stage,at) VALUES(?,?,?,?,'待确认',?)""",
                   (nid, wid, w["dept"], w["rate"], now))
        codes.append(w["code"])
    return nid, f"为 #{nid} {n['site']} 发起调用 {len(wids)} 人，{'、'.join(codes)}"


def _transition(db, p, role, op, now):
    if op == "attendance":
        rows = p.get("rows")
        _check(isinstance(rows, list) and all(isinstance(row, dict) for row in rows), "请检查核时明细")
        ids = _group([row.get("id") for row in rows], "核时记录")
    else:
        ids = _group(p.get("ids"), "调配记录")
        allowed = op == "decide" and _bool(p.get("approve"), "确认结果")
        reason = _text(p, "reason", "原因", 300, allowed)
        if allowed:
            _check(p.get("consent") is True, "请先核实并确认本人意愿")

    first_nid = None
    changes = []
    for i, ident in enumerate(ids):
        a = _get(db, "assignments", ident)
        n = _get(db, "needs", a["nid"])
        first_nid = first_nid or a["nid"]
        _check(n["status"] == "开放", "需求已关闭")
        code = _get(db, "workers", a["wid"])["code"]
        prefix = f"#{a['nid']} {code}"
        start = end = ""
        rest = mins = cost = 0
        if op == "decide":
            _check(a["owner"] == role and n["dept"] != role, "仅原部门可确认调用")
            _check(a["stage"] == "待确认", "该调用已处理，请刷新后再试")
            stage = "已排班" if allowed else "已退回"
            detail = "已核实本人意愿并确认排班" if allowed else "退回调用"
        elif op == "cancel":
            _check(n["dept"] == role, "仅用人部门可撤回调用")
            _check(a["stage"] in ("待确认", "已排班"), "此状态不可撤回")
            stage, detail = "已撤回", "撤回调用"
        else:
            _check(n["dept"] == role, "仅实际用人部门可核时")
            _check(a["stage"] == "已排班", "仅未核时的已排班记录可登记，请刷新")
            row = rows[i]
            absent = _bool(row.get("absent", False), "未到岗标记")
            if absent:
                stage, detail = "未到岗", "未到岗，释放名额"
            else:
                start, end = _span(row)
                _check(n["start"] <= start and end <= n["end"], f"{code} 的实到时段须在班内")
                length = duration(start, end)
                rest = _int(row.get("rest", 0), "休息分钟", 0, 1439)
                _check(rest < length, "休息时间须小于实到时长")
                mins = length - rest
                cost = wage(a["rate"], mins)
                stage, detail = "已核时", f"核时 {mins} 分钟，计 {cost/100:.2f} 元"
            reason = _text(row, "reason", "异常原因", 300,
                           not absent and start == n["start"] and end == n["end"])
        db.execute("""UPDATE assignments SET stage=?, actual_start=?, actual_end=?, rest=?, minutes=?,
                      cost=?, reason=?, at=? WHERE id=?""",
                   (stage, start, end, rest, mins, cost, reason, now, ident))
        changes.append(f"{prefix} {detail}" + (f"（{reason}）" if reason else ""))
    return first_nid, "；".join(changes)


def call(path, payload):
    """每次写入从校验到写日志在同一个事务中完成。业务错误自动回滚整个批次。"""
    _check(isinstance(payload, dict), "请求格式错误")
    op, role = payload.get("op"), payload.get("role")
    _check(role in (*DEPTS, HR), "请使用内部演练身份")
    read = op in ("state", "match")
    with closing(_db(path)) as db, db:
        db.execute("BEGIN" if read else "BEGIN IMMEDIATE")
        clock = datetime.now()
        today, now = clock.date(), clock.isoformat(" ", "seconds")
        if op == "state":
            return _state(db, today)
        if op == "match":
            return _match(db, _get(db, "needs", payload.get("nid")), today)
        if op in ("worker", "train", "active"):
            record = _person(db, payload, role, op, now)
        else:
            _check(role in DEPTS, "集团人事不可代替事业部操作")
            if op in ("need", "invite", "close"):
                record = _demand(db, payload, role, op, now, today)
            elif op in ("slot", "unslot"):
                record = _slot(db, payload, role, op)
            elif op in ("decide", "cancel", "attendance"):
                record = _transition(db, payload, role, op, now)
            else:
                raise Problem("不支持的操作")
        ident, text = record
        db.execute("INSERT INTO logs(at,role,text) VALUES(?,?,?)", (now, role, text))
        return {"id": ident}
