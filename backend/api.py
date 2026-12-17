"""两个台账共用入口和角色校验，局域网演练与静态站调用同一组函数。"""
import json
import engine
import balance
import assistant_local

ROLES = ("永润智配","永联物业","永联文旅","集团人事")


def init(path):
    engine.init(path)
    balance.init(path)


def request(path, raw):
    try:
        if len(raw) > 300000:
            raise ValueError("请求过长")
        data = json.loads(raw)
        if not isinstance(data,dict) or data.get("role") not in ROLES:
            raise ValueError("请先选择演练岗位")
        op = data.get("op")
        if not isinstance(op,str):
            raise ValueError("未知操作")
        if op == "draft":
            value = assistant_local.draft(data.get("text"))
        elif op.startswith("b_"):
            value = balance.call(path,data)
        else:
            value = engine.call(path,data)
            if op == "state":
                value["balance_rev"] = balance.call(path,dict(role=data["role"],op="b_revision"))["rev"]
        return json.dumps({"ok":True,"data":value},ensure_ascii=False,allow_nan=False,separators=(",",":"))
    except (engine.Problem,ValueError) as exc:
        return json.dumps({"ok":False,"error":str(exc)},ensure_ascii=False)
    except (KeyError,TypeError,OverflowError,RecursionError):
        return '{"ok":false,"error":"请检查字段和格式"}'
