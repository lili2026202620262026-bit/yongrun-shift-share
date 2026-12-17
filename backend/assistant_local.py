"""离线岗位分类与时段草稿。不能代替调度人员提交。"""
import math
import re
import unicodedata
from collections import Counter
from datetime import date, timedelta

# 开发者编写的短句；按岗位保存多个不同作业动作。不会记录或训练用户输入。
SAMPLES = {
    "分拣": "蔬菜按单拣货|按订单把菜分筐|食材挑选称重分装|生鲜配货拣选|挑菜按门店装筐|分选蔬果装袋|菜品过秤贴签",
    "分餐": "盒饭打包封盒|按份盛饭装盒|套餐分装|食堂窗口打饭|给餐盒加菜|配餐装盘|午餐打菜",
    "保洁": "擦桌子拖地|餐厅清洁消毒|清扫地面|洗餐具洗碗|楼道卫生清理|收桌洗盘子|打扫公共区域",
    "搬运": "货物装卸|把整箱货搬下车|出库装车|卸货码垛|扛米袋上楼|搬箱子入库|搬重物",
    "配送": "把午饭送到园区|跟车送餐|取餐送货|开车送货到各食堂|线路运输|跟车派送|运送餐盒",
    "帮厨": "后厨切菜|厨房配菜切丝|削皮洗菜|备菜切片|食材清洗去皮|厨师打下手|切配备料",
}


def gram(text):
    return Counter(g for n in (1, 2) for i in range(len(text) - n + 1)
                   if (g := text[i:i+n]).isalpha())


DOCS = [(job, gram(s)) for job, examples in SAMPLES.items() for s in examples.split("|")]
DF = Counter(t for _, tokens in DOCS for t in tokens)


def vector(row):
    values = {k: v * (1 + math.log((1 + len(DOCS)) / (1 + DF[k]))) for k, v in row.items() if k in DF}
    scale = math.sqrt(sum(v*v for v in values.values())) or 1
    return {k: v / scale for k, v in values.items()}


VECTORS = [(j, vector(s)) for j, s in DOCS]


def classify(text):
    direct = [j for j in SAMPLES if j in text]
    if len(direct) == 1:
        return direct[0], "岗位原词"
    v = vector(gram(text))
    scores = {j: 0 for j in SAMPLES}
    for j, doc in VECTORS:
        scores[j] = max(scores[j],sum(doc.get(t,0)*x for t,x in v.items()))
    top, nxt = sorted(scores, key=scores.get, reverse=True)[:2]
    if len(direct)>1 or scores[top]<.48 or scores[top]-scores[nxt]<.09:
        return "", "描述不明确，请手选岗位"
    return top, "本地相似作业描述"


def draft(raw):
    if not isinstance(raw, str) or not 1<=len(raw.strip())<=300:
        raise ValueError("输入一段 300 字以内的用工描述")
    text = unicodedata.normalize("NFKC",raw).strip()
    site = next((p for p in ["中央厨房", "食材配送中心", "园区食堂", "游客中心", "物业服务站", "职工食堂", "配送中心", "文化广场"] if p in text), "")
    desc = text.replace(site,"") if site else text
    job,source = classify(desc)
    day = re.search(r"(\d{4}-\d{2}-\d{2})",text)
    when = day.group(1) if day else next(((date.today()+timedelta(days=i)).isoformat()
        for i,t in enumerate(("今天","明天","后天")) if t in text),"")
    if not when and ("明早" in text or "明晚" in text):
        when = (date.today()+timedelta(days=1)).isoformat()
    span = re.search(r"(?<![\d-])(\d{1,2})(?:点(半|\d{1,2})?分?|[时:](\d{1,2})?分?)?\s*(?:至|到|[-~—])\s*(\d{1,2})(?:点(半|\d{1,2})?分?|[时:](\d{1,2})?分?)?(?![\d-])",text)
    start=end=""
    if span:
        a,m,m2,b,n,n2=span.groups()
        def tm(h,mm):
            h=int(h)
            if h < 12 and re.search("下午|晚上",text[:span.start()]): h+=12
            return f"{h:02}:{30 if mm=='半' else int(mm or 0):02}"
        start,end=tm(a,m or m2),tm(b,n or n2)
        if not all(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",x) for x in (start,end)) or end<=start:
            start=end=""
    def value(pattern):
        v=re.search(pattern,text)
        return int(v.group(1)) if v else None
    def amount(pattern):
        v=re.search(pattern+r"(\d+(?:\.\d{1,2})?)(?![\d.])",text)
        return float(v.group(1)) if v else None
    return dict(site=site,date=when,start=start,end=end,job=job,source=source,
                qty=value(r"(\d+)\s*(?:人|个|位|名)"),
                cap=amount(r"(?:预算|时薪|上限|最多|每小时|不超|不超过)(?:每小时|时薪)?[为是约不超过:\s]*"),
                market=amount(r"(?:临招|外招|急招价|对照价)[价约为是:\s]*"))
