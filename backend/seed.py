"""虚构的三个事业部、36 名钟点工与最近七天样例班次。无真实名册、联系方式。"""

import json
from datetime import timedelta


def populate(db, clock):
    from engine import DEPTS, duration, wage

    kitchen, estate, travel = DEPTS
    today = clock.date()
    tomorrow = (today + timedelta(days=1)).isoformat()
    stamp = clock.isoformat(" ", "seconds")
    workers = {}
    # 同姓师傅可凭稳定工号识别，部门之间不另建副档。
    names = "林陈沈周赵钱吴孙王冯唐马陆顾江朱罗张徐李季高何胡杨曹韩程邓宋童叶薛刘苏郑"
    for i, surname in enumerate(names, 1):
        dept = estate if i <= 12 else travel if i <= 24 else kitchen
        rate, trained, active = 1500, i not in (7, 17, 34), i not in (24, 36)
        skills = ["分拣", "保洁" if i <= 12 else "分餐"]
        if i in (8, 18, 30):
            rate, skills = 1800, ["分拣", "搬运"]
        if i in (11, 21, 23, 31, 32):
            rate, skills = 2000, ["搬运", "配送"]
        if 25 <= i <= 29:
            skills = ["分拣", "保洁", "分餐"]
        if i >= 33:
            rate, skills = 1800, ["帮厨", "分餐"]
        workers[i] = dept, rate
        db.execute("""INSERT INTO workers(id,code,name,dept,rate,skills,trained,active)
                      VALUES(?,?,?,?,?,?,?,?)""",
                   (i, f"YG{i:03d}", surname+"师傅", dept, rate,
                    json.dumps(skills, ensure_ascii=False), trained, active))

    def add_slots(wids, day, start, end, kind="共享"):
        db.executemany("INSERT INTO slots(wid,date,start,end,kind) VALUES(?,?,?,?,?)",
                       ((wid, day, start, end, kind) for wid in wids))

    def need(nid, dept, site, job, day, start, end, qty, cap, market, note="", status="开放", at=stamp):
        db.execute("""INSERT INTO needs(id,dept,site,job,date,start,end,qty,cap,market,note,status,published)
                      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                   (nid, dept, site, job, day, start, end, qty, cap*100, market*100, note, status, at))

    def log(at, role, text):
        db.execute("INSERT INTO logs(at,role,text) VALUES(?,?,?)", (at, role, text))

    # 每天封存一张历史单，轮换业务地点，近七日工时均来自真实的核时行。
    past = (
        (kitchen, "中央厨房", "分拣", "05:00", "11:00", 15, 18, [1, 3, 13]),
        (estate, "社区服务中心", "保洁", "13:00", "17:00", 15, 18, [25, 26]),
        (travel, "游客中心", "搬运", "08:00", "12:00", 20, 22, [8, 11, 31]),
        (kitchen, "园区食堂", "分餐", "10:30", "13:30", 15, 18, [13, 14, 15]),
        (estate, "物业服务站", "保洁", "14:00", "17:30", 15, 18, [26, 27, 28]),
        (travel, "景区餐厅", "分餐", "16:00", "19:00", 18, 20, [25, 33]),
        (kitchen, "食材配送中心", "分拣", "05:30", "10:30", 15, 18, [1, 2, 14, 16]),
    )
    for offset, (dept, site, job, start, end, cap, market, wids) in enumerate(past):
        nid = 4 + offset
        day = (today-timedelta(days=7-offset)).isoformat()
        need(nid, dept, site, job, day, start, end, len(wids), cap, market,
             status="关闭", at=day+" 04:00:00")
        add_slots(wids, day, start, end)
        at = day + " " + end + ":00"
        for wid in wids:
            owner, rate = workers[wid]
            rest = 15 if offset in (0, 6) else 0
            minutes = duration(start, end) - rest
            db.execute("""INSERT INTO assignments(nid,wid,owner,rate,stage,actual_start,actual_end,rest,
                         minutes,cost,at) VALUES(?,?,?,?,'已核时',?,?,?,?,?,?)""",
                       (nid, wid, owner, rate, start, end, rest, minutes, wage(rate, minutes), at))
        log(at, dept, f"#{nid} {site} {job} 已核时 {len(wids)} 人并关单")

    # 早班与下午错峰借用。原部门的自用安排不随调用改变。
    add_slots(range(25, 31), tomorrow, "05:00", "11:00", "自用")
    add_slots(range(25, 31), tomorrow, "13:00", "18:00")
    add_slots((31, 32, 33, 35), tomorrow, "11:00", "16:00")
    add_slots((1, 2, 3, 4, 13, 14, 15), tomorrow, "13:00", "17:00", "自用")
    add_slots((9, 19), tomorrow, "06:00", "10:00", "自用")
    add_slots((10, 20), tomorrow, "08:00", "12:00")
    add_slots((7, 8, 11, 17, 18, 21), tomorrow, "05:00", "11:00")
    add_slots((13, 14, 15, 16), tomorrow, "05:00", "11:00")
    add_slots((1, 2, 3, 4, 5, 6), tomorrow, "05:00", "11:00")
    before = (clock - timedelta(seconds=1)).isoformat(" ", "seconds")
    need(3, travel, "景区中转站", "搬运", tomorrow, "11:30", "15:30", 2, 20, 22,
         "展位物资装卸，集合后统一安排。", at=before)
    need(2, estate, "园区服务中心", "保洁", tomorrow, "13:30", "17:30", 4, 15, 18,
         "公共区域清洁，提前领取工具。", at=before)
    need(1, kitchen, "中央厨房", "分拣", tomorrow, "05:00", "11:00", 10, 15, 18,
         "早间食材分拣，按批次核对配送清单。")
    log(before, kitchen, f"发布 {tomorrow} 13:00–18:00 共享时段，6 人")
    log(before, estate, f"发布 {tomorrow} 05:00–11:00 共享时段，9 人")
    log(before, travel, f"发布 {tomorrow} 05:00–11:00 共享时段，7 人")
    log(stamp, kitchen, f"发布 #1 中央厨房 分拣 10 人，{tomorrow} 05:00–11:00")
