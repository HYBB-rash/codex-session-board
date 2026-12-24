"""Read-only checks for the execution service experiment. No clients are started."""
import json
import re
import sys
from itertools import product
from pathlib import Path

if not __debug__:
    raise RuntimeError("Use Python without -O")
ROOT = Path(__file__).resolve().parent / "receipts"
VERSIONS = {"168": "0.168.0", "desktop": "0.179.0-alpha.5.1", "180": "0.180.0"}
DIGESTS = {
    "168": "a8cb58c528c76e7313d4a70294ec614757b0f4c7bf9683e11c88ecad8c3d421b",
    "desktop": "a0cf6db450c63382a7b403e7a099c0e1e039d5c920462a670bd8bdcb5b0c1ea4",
    "180": "046cfe6da4cb02263537141873d63f8a7b457062aabc4a47d99a08c37ccec51b",
}
FLAGS = {"input": "waitingOnUserInput", "approval": "waitingOnApproval"}
METHODS = {"input": "item/tool/requestUserInput", "approval": "item/commandExecution/requestApproval"}


def load(name):
    return [json.loads(line) for line in (ROOT / (name + ".jsonl")).read_text().splitlines()]


def selects(rows, op):
    return [r for r in rows if r["op"] == op]


def one(rows, op):
    [row] = selects(rows, op)
    return row


def trial(folder, version, kind, repeat=None):
    name = f"late/trial{repeat}" if repeat else f"{folder}/{version}-{kind}"
    rows = load(name)
    env = one(rows, "environment")
    assert rows[0] == env and rows[-1] == one(rows, "end")
    assert env["scenario"] == ("writers" if folder == "writers" else "pair")
    assert env["cli"] == "codex-cli " + VERSIONS[version] and env["kind"] == kind
    builds = {"writers": "1.6.3", "before": "1.6.3", "timer": "1.6.4", "paired": "1.6.4", "integration": "1.6.55"}
    assert env["enhancer"] == builds[folder]
    assert env["cliSha256"] == DIGESTS[version]
    times = [r["ms"] for r in rows]
    assert times == sorted(times)
    p = rows[-1]["processes"]
    assert p["shared"] == p["ssh"]
    return rows, p


def check_reads(rows, phase, request, kind):
    selected = [r for r in selects(rows, "read")
                if r["phase"] == phase and r["thread"] == request["thread"]]
    assert request["method"] == METHODS[kind]
    live = "ssh" if request["who"] == "shared" else "second-reader"
    assert [r["who"] for r in selected] == ["ssh", "second-reader"]
    for r in selected:
        owner = r["who"] == live
        assert r["turn"] == request["turn"] and not r["ended"] and r["loaded"] == owner
        assert r["latest"] == ("inProgress" if owner else "interrupted")
        assert r["status"]["type"] == ("active" if owner else "notLoaded")
        assert r["status"].get("activeFlags", []) == ([FLAGS[kind]] if owner else [])


def check_cards(row, threads, expected, kinds):
    state = {"B": "blocked", "A": "in_progress", "R": "review", "?": "unclassified"}
    assert [c["thread"] for c in row["cards"]] == threads
    assert row["peakCards"] == (4 if row["phase"] == "no-observer" else 2)
    for c, code, kind in zip(row["cards"], expected, kinds):
        assert c["state"] == state[code] and c["canDefer"] == (code == "R")
        assert c.get("automaticState") == (None if code == "?" else state[code])
        if code == "B":
            assert ("批准" if kind == "approval" else "回答") in c["reason"]
    calls = row["controlCalls"]
    assert set(calls) <= {"thread/list", "archiveList", "project/list", "thread/read",
                          "thread/loaded/list", "thread/turns/list", "fs/readFile"}
    if row["phase"] == "two-observers":
        assert calls["thread/read"] == 4 and calls["thread/turns/list"] == 4
    elif row["phase"] in ("no-observer", "revoked", "one-remaining", "all-revoked"):
        assert not any(x in calls for x in ["thread/read", "thread/turns/list", "thread/loaded/list"])
    elif expected != "RR":
        assert calls["thread/read"] >= 2 and calls["thread/turns/list"] >= 2


def paired(version, kind, folder):
    rows, p = trial(folder, version, kind)
    assert p["ssh"] != p["second-owner"] == p["second-reader"] == p["additional-reader"]
    first, second, resumed = selects(rows, "request")
    assert first["who"] == "shared" and second["who"] == resumed["who"] == "second-owner"
    assert first["thread"] == resumed["thread"] != second["thread"]
    assert len({r["turn"] for r in (first, second, resumed)}) == 3
    other = "input" if kind == "approval" else "approval"
    check_reads(rows, "waiting", first, other)
    check_reads(rows, "waiting", second, kind)
    check_reads(rows, "new-turn", resumed, kind)
    delivered = one(rows, "delivered")
    assert delivered["method"] == "thread/status/changed"
    assert delivered["thread"] == second["thread"] and delivered["flag"] == FLAGS[kind]
    expected = {"initial": "BA", "poll-initial": "BA", "notification": "BB", "no-observer": "B?",
                "two-observers": "BB", "one-remaining": "BB", "all-revoked": "B?",
                "poll-only": "BB", "revoked": "B?", "rechecked": "BB", "withheld": "BA",
                "completed": "RR", "new-turn": "BR", "new-completed": "RR"}
    samples = selects(rows, "sample")
    assert [r["phase"] for r in samples] == list(expected)
    for row in samples:
        phase = row["phase"]
        kinds = [kind if phase.startswith("new-") else other, kind]
        check_cards(row, [first["thread"], second["thread"]], expected[phase], kinds)
        if phase in ("poll-only", "withheld"):
            assert row["msSinceStart"] >= 4000
    saved, blocked = one(rows, "deferral"), one(rows, "rejected-deferral")
    assert (saved["state"], saved["turn"]) == ("deferred", first["turn"])
    assert (blocked["state"], blocked["turn"]) == ("blocked", resumed["turn"])
    assert blocked["version"] == saved["version"] == samples[-2]["cards"][0]["version"]
    assert samples[-1]["cards"][0]["version"] > blocked["version"]
    if folder == "paired":
        assert not selects(rows, "handoff-ticks")
    else:
        handoff = one(rows, "handoff-ticks")
        assert handoff["after"] == "blocked" and handoff["flag"] == FLAGS[kind]
        ticks = handoff["ticks"]
        expected = ["deferred", None, None] if folder == "before" else ["deferred"]
        assert [t["state"] for t in ticks] == expected
        assert all(abs(t["elapsed"] - 4000*n) < 200 for n, t in enumerate(ticks, 1))
        assert ticks[-1]["elapsed"] <= samples[-2]["msSinceStart"] < 4000*(len(ticks)+1)
        if folder in ("timer", "integration"):
            assert samples[-2]["controlCalls"]["thread/loaded/list"] >= 2
    return {r["phase"]: round(r["msSinceStart"]) for r in samples}


def writers(version, kind, repeat=None):
    rows, p = trial("writers", version, kind, repeat)
    assert p["ssh"] != p["isolated"]
    phases = ("running waiting resumed loaded-idle new-turn new-wait crashed crashed-again "
              "shared-running shared-wait shared-idle after-unload settled").split()
    if repeat:
        phases.append("late")
    files = selects(rows, "writer")
    assert [x["phase"] for x in files] == phases and len({x["thread"] for x in files}) == 1
    seed, a, b, c = selects(rows, "request")
    assert all(x["method"] == METHODS[kind] for x in [seed, a, b, c])
    assert a["who"] == b["who"] == "isolated" and c["who"] == "shared"
    assert len({x["turn"] for x in [a, b, c]}) == 3
    assert [x["turn"] for x in files] == [a["turn"]]*4 + [b["turn"]]*4 + [c["turn"]]*(len(files)-8)
    assert all(x["thread"] == files[0]["thread"] for x in (a, b, c))
    killed = one(rows, "child-exited")
    assert killed["signal"] == "SIGKILL" and files[5]["ms"] < killed["ms"] < files[6]["ms"]
    assert files[0]["matching"] and all(f["present"] for f in files[:11])
    assert all(f["unchanged"] and not f["matching"] for f in files[1:11])
    assert files[12]["ms"] - files[11]["ms"] > 2500
    if (version, kind) == ("desktop", "approval") and not repeat:
        assert all(x["present"] and x["unchanged"] and not x["matching"] for x in files[11:])
    else:
        assert not files[-1]["present"] and sum(f["matching"] for f in files[11:]) > 0
    if repeat:
        assert files[13]["ms"] - files[12]["ms"] > 10000
        assert not any(x["present"] for x in files[11:])
    for i, entry in enumerate(files):
        reads = [r for r in selects(rows, "read") if r["phase"] == entry["phase"]]
        extra = ["isolated"] if i < 6 else ["shared"] if 8 <= i <= 10 else []
        assert [r["who"] for r in reads] == extra + ["ssh"]
        for r in reads:
            assert (r["thread"], r["turn"]) == (entry["thread"], entry["turn"])
            loaded = r["who"] != "ssh" or 8 <= i <= 10
            ended = i == 3 or i >= 10
            assert r["loaded"] == loaded and r["ended"] == ended
            assert r["latest"] == ("completed" if ended else "inProgress" if loaded else "interrupted")
            assert r["status"]["type"] == ("notLoaded" if not loaded else "idle" if ended else "active")
            assert r["status"].get("activeFlags", []) == ([FLAGS[kind]] if loaded and i in (1, 5, 9) else [])


def windows():
    cases = {(r["mode"], r["case"]): r["lines"] for r in load("windows")}
    assert len(cases) == 6
    for name in ("plain", "auto", "ws"):
        lines = cases["desktop", name]
        assert lines[:2] == ["desktop 26.1215.41732", "codex-cli " + VERSIONS["desktop"]]
        data = json.loads(lines[-1])
        assert data["mode"] == name and not data["exception"]
        assert data["workspace"]["registered"] == (name != "ws")
        if name != "ws":
            assert data["workspace"]["sessions"] == 0
        if name != "plain":
            assert json.loads(lines[2])["status"] == "running"
        transport = "websocket" if name == "ws" else "stdio"
        assert sum(line.endswith("hostId=local transport=" + transport) for line in lines) == 2
        assert f"connected Unix peers {int(name == 'ws')}" in lines
        assert f"listening Unix peers {int(name != 'plain')}" in lines
    for name in ("warm", "cold", "split"):
        raw = "\n".join(cases["ssh", name])
        assert "desktop 26.1215.41732" in raw and "ssh-websocket-v0" in raw
        assert 'connectionError={"code":"login-required"}' in raw
        listener, server, proxy = re.findall(
            r'u_str (LISTEN|ESTAB)\s+\d+\s+\d+\s+(remote-default-socket|\*)\s+(\d+)'
            r'\s+\*\s+(\d+) users:\(\("codex",pid=(\d+),fd=\d+\)\)', raw)
        assert listener[:2] == ("LISTEN", "remote-default-socket")
        assert server[:2] == ("ESTAB", listener[1]) and proxy[:2] == ("ESTAB", "*")
        assert listener[4] == server[4] != proxy[4] and server[2:4] == proxy[3:1:-1]
        assert proxy[4] + " codex app-server proxy" in raw
        priors = re.findall(r"^(different-home-prior|prior)=(\d+)$", raw, re.M)
        assert [k for k, _ in priors] == {"warm": ["prior"], "cold": [], "split": ["different-home-prior"]}[name]
        if priors:
            assert (priors[0][1] == server[4]) == (name == "warm")


def headless():
    rows = load("exec")
    methods = ("local", "remote", "wire")
    cases = {("env", f"{m}-{c}") for m, c in product(methods, ("auto", "disabled", "desktop", "both"))}
    cases.update(("exec", name) for name in ("crash", "local", "mixed", "remote", "sdk", "stream"))
    assert len(rows) == 35 and {(r["suite"], r["case"]) for r in rows} == cases
    for suite, case in cases:
        trials = [r for r in rows if (r["suite"], r["case"]) == (suite, case)]
        assert [r["sequence"] for r in trials] == ([1] if case == "crash" else [1, 2])
        for r in trials:
            active = r["active"]
            shared = case.startswith("remote") or (case == "mixed" and r["sequence"] == 2)
            assert (r["mode"] == "remote") == shared
            assert active["loaded"] == shared and not active["ended"]
            assert active["status"] == ("active" if shared else "notLoaded")
            assert active["turn"] == ("inProgress" if shared else "interrupted")
            assert bool(r["changes"]) == shared
            if case == "mixed":
                assert active["source"] == "exec"
            if case == "crash":
                assert r["signal"] == "SIGKILL" and active == r["gone"] == r["recheck"]
            else:
                assert r["newTurn"] and r["sameThread"] == (r["sequence"] == 2)
                assert r["done"]["ended"] and r["done"]["turn"] == "completed"


def historical_formats():
    rows = load("legacy")
    assert len(rows) == 17 and all(x["observer"] == "0.180.0" for x in rows)
    locks = {r["case"]: r for r in rows if r["suite"] == "locks"}
    assert set(locks) == set(("120.local 120.warm 130.warm 140.warm 140.repeat 150.local "
                              "180.local 180.sdk 180.stream 180.remote 180.crash").split())
    for name, row in locks.items():
        held = int(name[:3]) >= 150
        assert row["initial"] == row["active"]["lock"] == row["beforeRelease"]
        assert row["initial"]["file"] == held
        if name == "180.crash":
            assert row["gone"] == row["active"] and row["recheck"]["file"]
        else:
            assert not row["clean"]["lock"]["file"]
    old = {r["case"]: r for r in rows if r["suite"] == "discovery"}
    for ver, mode in product((120, 130, 140), ("normal", "crash")):
        row = old[f"{ver}.{mode}"]
        assert row["viaNames"] == 1 and row["target"]["has"] == (ver == 140)
        assert len(row["live"]) == 12 and row["live"] == row["stale" if mode == "crash" else "after"]
        for kind, index, limit in product(("default", "exec", "all"), ("db", "scan"), (1, 100)):
            assert row["live"][f"{kind}_{index}_{limit}"]["has"] == (ver == 140 and kind != "default")
        active = row["active"]
        assert active == row["recheck"] and not active["lock"] and not active["ended"]
        assert active["phase"] == "notLoaded" and active["turn"] == "interrupted"
        assert active["timeline"]["unsupported"]
        if mode == "crash":
            assert row["gone"] == active
        else:
            assert row["done"]["ended"] and row["done"]["turn"] == "completed"


def main():
    global ROOT
    if len(sys.argv) == 2:
        ROOT = Path(sys.argv[1])
    windows()
    headless()
    historical_formats()
    print("6 signed-out window cases, 35 headless turns, 17 filesystem and discovery cases verified")
    for repeat in range(1, 5):
        writers("desktop", "approval", repeat)
    print("4 extended unload trials verified, no residual lock in retests")
    for kind in FLAGS:
        times = paired("desktop", kind, "integration")
        print("integration", kind, "silent handoff", times["new-turn"], "ms")
    for version, kind in product(VERSIONS, FLAGS):
        times = paired(version, kind, "paired")
        before = paired(version, kind, "before")
        timer = paired(version, kind, "timer")
        writers(version, kind)
        print(version, kind, "verified ms", {k: times[k] for k in ("notification", "poll-only", "new-turn")},
              "silent handoff", before["new-turn"], "->", timer["new-turn"])


if __name__ == "__main__":
    main()
