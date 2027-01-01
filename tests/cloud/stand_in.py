"""Plays Claude Code and Codex for the tests. What it does is in the JSON file named by
LOCALDUB_STAND_IN; every request it gets is added to `<that file>.log`."""

import json
import os
import sys
import time
from pathlib import Path

PLAN = Path(os.environ["LOCALDUB_STAND_IN"])
LOG = PLAN.with_suffix(".log")
plan = json.loads(PLAN.read_text(encoding="utf-8"))
args = sys.argv[1:]
sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")


def say(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def note(**entry):
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def requests_so_far():
    lines = LOG.read_text(encoding="utf-8").splitlines() if LOG.is_file() else []
    return sum("body" in json.loads(line) for line in lines)


def answer(text):
    """The next planned answer: a dict, or a word that names a kind of trouble."""
    n = requests_so_far()
    body = json.loads(text)
    note(body=body, args=args, cwd=os.getcwd(), files=os.listdir("."), env=sorted(os.environ))
    steps = plan.get("steps", [])
    step = steps[min(n, len(steps) - 1)] if steps else "ok"
    if step == "hang":
        time.sleep(120)
    if step == "ok":
        return {"lines": [{"id": x["id"], "text": f"Veta {x['id']}."} for x in body["translate"]]}
    return step


def claude():
    if args[:2] == ["auth", "status"]:
        print(json.dumps(plan.get("status", {}), indent=2))
    elif "stream-json" in args:
        for line in sys.stdin:
            kind = json.loads(line)["request"]["subtype"]
            inner = {"request_id": kind, "subtype": "success", "response": plan.get(kind, {})}
            say({"type": "control_response", "response": inner})
    else:
        step = answer(sys.stdin.read())
        good = {"type": "result", "subtype": "success", "is_error": False}
        if isinstance(step, dict):
            say(good | {"result": "", "structured_output": step})
        else:
            say(good | {"is_error": True, "result": step})


def codex():
    if args == ["--version"]:
        print(plan.get("version", "codex-cli 1.0.0"))
        return
    for line in sys.stdin:
        m = json.loads(line)
        method = m.get("method")
        if "id" not in m or method is None:
            note(unasked=m)
            continue
        result = plan.get(method, {})
        if method == "thread/start":
            note(thread=m["params"])
            result = {"thread": {"id": "t1"}}
        say({"id": m["id"], "result": result})
        if method == "turn/start":
            say({"id": 99, "method": "item/tool/call", "params": {}})  # must be refused
            note(turn=m["params"])
            step = answer(m["params"]["input"][0]["text"])
            if isinstance(step, dict):
                item = {"type": "agentMessage", "text": json.dumps(step, ensure_ascii=False)}
                say({"method": "item/completed", "params": {"item": item}})
                say({"method": "turn/completed", "params": {"turn": {"status": "completed"}}})
            else:
                error = {"message": step, "codexErrorInfo": step}
                turn = {"status": "failed", "error": error}
                say({"method": "turn/completed", "params": {"turn": turn}})


codex() if args[:1] in (["app-server"], ["--version"]) else claude()
