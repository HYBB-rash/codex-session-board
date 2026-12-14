"""Recompute counts and response windows from the redacted lab streams."""

import json
import sys
from collections import Counter
from pathlib import Path
from statistics import median

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "receipts"
if not __debug__:
    raise SystemExit("Run without -O")


def load(name):
    with (ROOT / f"{name}.jsonl").open() as source:
        rows = [json.loads(line) for line in source]
    assert rows[-1]["op"] == "end", name
    return rows


def find(rows, op, **keys):
    return [
        row for row in rows if row.get("op") == op and all(row.get(k) == v for k, v in keys.items())
    ]


def one(rows, op, **keys):
    matches = find(rows, op, **keys)
    assert len(matches) == 1, (op, keys, len(matches))
    return matches[0]


def contrast(rows, phase):
    samples = find(rows, "read", phase=phase)
    assert [x["who"] for x in samples[:4]] == ["A", "B", "S", "A"]
    assert len({(r["thread"], r["turn"], tuple(r["input"])) for r in samples}) == 1
    assert [(r["threadStatus"]["type"], r["status"]) for r in samples[:4]] == [
        ("active", "inProgress"),
        ("notLoaded", "interrupted"),
        ("notLoaded", "interrupted"),
        ("active", "inProgress"),
    ]
    return samples[0]["turn"]


def wires():
    for rev in ["1e7983ad", "0055bf40"]:
        rows = load(rev + "-wire")
        for created in find(rows, "created"):
            thread = created["thread"]
            sub = [x for x in rows if x.get("thread") == thread]
            contrast(sub, "held")
            assert "task_complete" not in one(sub, "disk", phase="held")["items"]
            assert "task_complete" in one(sub, "disk", phase="released")["items"]
            assert not any(
                x["who"] in ["B", "S"] and x["method"].startswith("turn/")
                for x in find(sub, "event")
            )
            states = [(x["state"], x.get("version")) for x in find(sub, "board")]
            assert states == (
                [("in_progress", 1), ("blocked", 2), ("recovery", None), ("recovery", None)]
                if rev == "1e7983ad"
                else [("in_progress", 1), ("recovery", None), ("in_progress", 1), ("review", 2)]
            )
            print(rev, created["mode"], states)
    live = [one(rows, "read", phase=phase) for phase in ["alive", "dead", "restarted"]]
    for key in ["thread", "turn", "input", "threadStatus", "status", "timeline", "completedAt"]:
        assert all(x[key] == live[0][key] for x in live), key
    assert [x["received"] for x in find(rows, "pending-replay")] == [True, True]
    assert [x["status"] for x in find(rows, "unsub-after-reads")] == ["notSubscribed"] * 2
    assert one(rows, "turn-from-nonsubscriber")["unsubscribe"] == "notSubscribed"
    assert one(rows, "fork")["unsubscribe"] == "unsubscribed"
    assert one(rows, "read", phase="long", who="Z")["status"] == "inProgress"
    assert one(rows, "read", phase="long", who="S")["status"] == "interrupted"
    assert [x["status"] for x in find(rows, "read", phase="second-executor")] == [
        "inProgress",
        "interrupted",
        "interrupted",
        "inProgress",
    ]
    for phase in ["approval", "input"]:
        assert one(rows, "read", phase=phase, who="A")["threadStatus"]["activeFlags"]
        assert one(rows, "read", phase=phase, who="S")["status"] == "interrupted"
    model = load("decode")
    for phase in ["paused", "unpaused"]:
        turn = contrast(model, phase)
        assert [r["who"] for r in find(model, "answer-checked", turn=turn, matched=True)] == [
            "A",
            "B",
            "S",
        ]
    assert [r["answer"] for r in find(model, "eos")] == [
        "The capital of France is Paris.",
        "The capital of Italy is Rome.",
    ]
    assert [x["state"] for x in find(model, "board")] == [
        "in_progress",
        "recovery",
        "in_progress",
    ] + ["review"] * 4
    print(
        "CPU model", [(r["turn"], r["watchHits"]) for r in find(model, "answer-checked", who="B")]
    )


def routes():
    rows = load("coverage")
    print("same-second", one(rows, "same-second"))
    receipts = find(rows, "receipt")
    assert (
        receipts[0]["revision"] != receipts[1]["revision"]
        and receipts[0]["turn"] == receipts[1]["turn"]
    )
    assert (
        len({r["revision"] for r in receipts[1:]}) == 1
        and receipts[1]["turn"] != receipts[2]["turn"]
    )
    for source in ["local", "ssh"]:
        pair = find(rows, "pair", executor=source)
        assert [r["live"][0][1] for r in pair] == ["in_progress", "in_progress", "review"]
        assert all(len(r["live"]) == 1 and not r["recovering"] for r in pair)
    daemon = load("daemon")
    assert (
        one(daemon, "init", who="owner")["process"]
        == one(daemon, "init", who="via-ssh")["process"]
        != one(daemon, "init", who="independent")["process"]
    )
    assert one(daemon, "provider", stage="after-disconnect")["observer"]
    assert one(daemon, "provider", stage="after-version")["owner"]
    print(
        "proxy",
        [
            (a["who"], len(a["statuses"]), a["details"], a["requests"])
            for a in find(daemon, "audit")
        ],
    )
    print("joined", [(a["stage"], a["loaded"], a["events"]) for a in find(daemon, "bootstrap")])
    watch = load("watch")
    assert (
        one(watch, "independent")["recovery"] == 0
        and len(find(watch, "foreign", found=-32600)) == 2
    )
    for item in find(watch, "signals"):
        other = one(watch, "read", phase=item["label"], who="same")
        print("fs", item["label"], [v[0] for v in item["watched"]], other["status"])


def windows():
    for name in ["passive", "desktop"]:
        rows = load(name)
        wins = find(rows, "window")
        assert len(wins) == 2 and wins[0]["pid"] == wins[1]["pid"]
        for who in (1, 2):
            events = [
                e
                for e in find(rows, "window-event", who=who)
                if e["phase"] not in ["disposed", "disconnect"]
            ]
            for channel in ["post:mcp-notification", "notification"]:
                counts = Counter(e["method"] for e in events if e["kind"] == channel)
                print(name, who, channel, dict(counts))
            assert not any(
                e["kind"] == "post:mcp-notification"
                and e["method"] in ["thread/reverted", "thread/closed", "item/completed"]
                for e in events
            )
        print(name, "board", [(x["phase"], x["state"]) for x in find(rows, "desktop-board")])
    assert one(rows, "read", phase="proxy")["turn"] == one(rows, "read", phase="tui-live")["turn"]
    assert one(rows, "read", phase="proxy")["status"] == "inProgress"
    assert one(rows, "read", phase="tui-live")["turnStatus"] == "interrupted"
    assert len(find(rows, "new-client", status="ready", same=False)) == 2


def scale():
    for name in ["1e7983ad-scale", "1e7983ad-primed", "0055bf40-scale"]:
        rows = load(name)
        print(name, "6 refreshes", [(x["n"], x["age"], x["reads"]) for x in find(rows, "stable")])
        print(
            name,
            "18 ticks (total, life)",
            [(x["total"], x["reads"]) for x in find(rows, "scale", label="tick")],
        )
        for f in (0, 3):
            samples = find(rows, "visible", failures=f)
            assert len(samples) == 4
            print(name, "barriers", f, [r["recovery"] for r in samples])
            if name.startswith("0055"):
                assert all((x["normal"], x["recovery"]) == (33, f) for x in samples)
                assert all(
                    (r["n"], r["recovery"]) == (33, f) for x in samples for r in x["published"]
                )
    echo = load("echo")
    for name in ["all", "blind", "verify"]:
        steps = find(echo, "observed", name=name)
        assert [r["version"] for r in steps[:4]] == [2, 3, 4, 5]
        print(
            "echo",
            name,
            sum(r["n"] for r in steps[:4]),
            sum(r["life"] for r in steps[:4]),
            steps[-1]["version"],
        )
    assert len(find(echo, "proof", sameHead=True, equal=True)) == 4


def compare(name):
    rows = load(name)
    for strategy in ["poll", "tick", "events", "board", "slow", "hybrid", "linked"]:
        costs = find(rows, "cost", strategy=strategy)
        assert all(c["unfinished"] == 0 and sum(c["methods"].values()) == c["n"] for c in costs)
        calls = [n for c in costs for n in c["lifeMs"]]
        changes = find(rows, "projection", strategy=strategy)
        stages = find(rows, "stimulus")
        limits = [s["time"] for s in stages[1:]] + [costs[-1]["to"]]
        latency = []
        final_misses = []
        for s, limit in zip(stages, limits):
            if strategy == "linked" and not s["label"].startswith("other-"):
                continue
            t = one(rows, "identity", label=s["label"])["turn"]
            before = [e for e in changes if e["id"] == s["id"] and e["time"] < limit]
            matches = [
                e
                for e in before
                if e["time"] >= s["time"] and (e.get("turn"), e["status"]) == (t, s["status"])
            ]
            delay = round(matches[0]["time"] - s["time"], 2) if matches else None
            assert delay == one(rows, "outcome", strategy=strategy, label=s["label"])["delay"]
            latency.append(delay)
            if not before or (before[-1].get("turn"), before[-1]["status"]) != (t, s["status"]):
                final_misses.append(s["label"])
        seed = stages[0]["id"]
        retreats = sum(
            1
            for e in changes
            if e["id"] == seed and e["time"] >= stages[0]["time"] and e["status"] == "recovery"
        )
        print(
            name,
            strategy,
            [(c["n"], c["life"]) for c in costs],
            latency,
            "wrong or unknown at end",
            final_misses,
            "seed recoveries",
            retreats,
            "life bytes",
            sum(c["lifeBytes"] for c in costs),
            "median ms",
            round(median(calls), 3) if calls else "-",
        )


def race():
    for name in ["race", "race-ledger", "race-tail", "race-head"]:
        data = load(name)
        first, last = find(data, "guard")[:2]
        for k in ("status", "updatedAt", "revision"):
            assert first[k] == last[k], (
                f"{name}: no same-second collision, rerun the isolated scenario"
            )
        new = one(data, "read", phase="owner-stop")
        old = one(data, "read", phase="before")
        assert (
            old["turn"] != new["turn"]
            and old["status"] == "completed"
            and new["status"] == "interrupted"
        )
        assert "turn_aborted" in one(data, "disk", phase="after-interrupt")["items"]
        assert first["ms"] < new["ms"] < last["ms"]

        def records(stage, data=data):
            return one(data, "board", stage=stage)["records"]

        if name == "race-head":
            assert not one(data, "validate-head")["match"] and records("after-guard") == []
            assert records("after-catalog") == [[1, new["turn"], "interrupted"]]
            assert one(data, "end")["errors"] == ["thread/read"]
        else:
            assert records("after-guard") == [[1, old["turn"], "completed"]]
            assert not one(data, "end")["errors"]
            if name == "race-ledger":
                assert one(data, "proof")["equal"] and one(data, "proof")["sameHead"]
                assert records("after-catalog") == records("after-guard")
                assert records("expired")[-1] == [2, new["turn"], "interrupted"]
            else:
                assert records("after-watch")[-1] == [2, new["turn"], "interrupted"]
                if name == "race-tail":
                    assert find(data, "tail-check", summary=True, latest=False)
        print(
            name,
            [
                (r["stage"], r.get("state"), r.get("version"))
                for r in find(data, "board")
                if r["stage"] != "published"
            ],
        )
    changes = load("echo-tail")
    assert len(find(changes, "tail-check", summary=True, latest=True)) == 4
    for name in ("all", "verify", "blind"):
        rows = find(changes, "observed", name=name)
        print(
            "echo-tail",
            name,
            sum(x["n"] for x in rows[:4]),
            sum(x["life"] for x in rows[:4]),
            rows[-1]["version"],
        )
        assert rows[-1]["version"] == (5 if name == "blind" else 6)


if __name__ == "__main__":
    race()
    wires()
    routes()
    windows()
    scale()
    for filename in ("compare", "compare-ssh"):
        compare(filename)
    if (ROOT / "repeat").is_dir():
        compare("repeat/compare")
        for phase in ["paused", "unpaused"]:
            contrast(load("repeat/decode"), phase)
        assert len(find(load("repeat/echo"), "proof", equal=True, sameHead=True)) == 4
        assert len(find(load("repeat/passive"), "window", extraSubscriptions=0)) == 2
        assert one(load("repeat/watch"), "independent")["recovery"] == 0
