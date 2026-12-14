from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import sys
import tarfile
from tempfile import NamedTemporaryFile, TemporaryDirectory

from candidate_receipt import candidate_identity
from release_gate import INSTALLATION_ASSERTIONS, check_platforms, evidence_entries, live_results, live_scope
from release_identity import json_file, need


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def merge(entries, incoming, conflicts):
    scope = incoming["check"], incoming["platform"]
    current = entries.get(scope)
    if current:
        old = {item["index"]: item["status"] for item in current["assertions"]}
        new = {item["index"]: item["status"] for item in incoming["assertions"]}
        differing = [index for index in old.keys() & new.keys() if old[index] != new[index]]
        if differing:
            conflicts.append({"check": scope[0], "platform": scope[1], "indexes": sorted(differing)})
            return
        if old.keys() > new.keys():
            return
        if not old.keys() <= new.keys():
            conflicts.append({"check": scope[0], "platform": scope[1],
                              "reason": "现场时间按需求记录，请提供覆盖两份断言的单次回执"})
            return
        if old.keys() == new.keys() and timestamp(incoming["observedAt"]) <= timestamp(current["observedAt"]):
            return
    entries[scope] = incoming


def collect(project, root, version, manifest, imports, gate):
    identity, archives = candidate_identity(root, version, manifest)
    candidate = json_file(project / "acceptance/candidate-map.json")
    checks = tuple(candidate["goal_checks"])
    counts = {check: 1 for check in checks}
    now = datetime.now(timezone.utc)
    entries, conflicts, rejected = {}, [], []

    def accept(row, origin):
        check, platform = row["check"], row["platform"]
        try:
            release = identity["archives"][platform]
            live_scope(row, platform, release, now)
            assertions = row["assertions"]
            results = live_results(row, platform, release, root, now, counts[check])
            indexes = [item["index"] for item in assertions]
            need(indexes and len(set(indexes)) == len(indexes)
                 and all(type(index) is int and 1 <= index <= len(results) and results[index - 1][0] != "pending"
                         for index in indexes), "逐条断言、附件或摘要无效")
            merge(entries, row, conflicts)
        except (KeyError, ValueError, TypeError, AttributeError, OSError) as error:
            rejected.append({"source": str(origin), "check": check, "platform": platform,
                             "reason": str(error)})

    installations = {}
    for source in imports or ():
        imported, installed = evidence_entries(json_file(source), identity, checks)
        for row in imported.values():
            accept(row, source)
        for scope, row in installed.items():
            need(scope not in installations, f"安装凭证重复 {scope}")
            results = live_results(row, scope[1], identity["archives"][scope[1]], root, now,
                                   len(INSTALLATION_ASSERTIONS[scope]))
            if any(state != "pass" for state, _ in results):
                rejected.append({"source": str(source), "reason": f"安装凭证未通过 {scope}"})
            else:
                installations[scope] = row
    missing, failed = [], []
    passed = 0
    for check, count in counts.items():
        for platform in check_platforms(check):
            assertions = entries.get((check, platform), {}).get("assertions", [])
            by_index = {item["index"]: item for item in assertions}
            for index in range(1, count + 1):
                item = by_index.get(index)
                scope = {"check": check, "platform": platform, "index": index}
                if item is None:
                    missing.append(scope)
                elif item["status"] == "pass":
                    passed += 1
                else:
                    failed.append({**scope, "status": item["status"], "observation": item.get("observation")})
    missing.extend({"mode": mode, "platform": platform} for mode, platform in INSTALLATION_ASSERTIONS if (mode, platform) not in installations)
    output = root / f"collected-{version}.json"
    report = {"candidate": version, "observations": len(entries), "passed": passed, "missing": missing, "failed": failed,
              "conflicts": conflicts, "rejected": rejected}
    if conflicts or rejected:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 1
    evidence = {"schemaVersion": 1, "sourceSha256": identity["candidate"]["sourceSha256"],
                "runs": [entries[scope] for scope in sorted(entries)], "installationRuns": list(installations.values())}
    root.mkdir(parents=True, exist_ok=True)
    write_json(output, evidence)
    report["evidence"] = str(output)
    if gate:
        gate_path = root / f"collected-gate-{version}.json"
        code = run_gate(archives, output, gate_path)
        report["gate"] = str(gate_path)
    else:
        code = 1 if failed else 2 if missing else 0
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return code


def write_json(path, value):
    with NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as buffer:
        temporary = Path(buffer.name)
        try:
            json.dump(value, buffer, ensure_ascii=False, indent=2)
            buffer.write("\n")
            buffer.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def run_gate(archives, evidence, output):
    with TemporaryDirectory(prefix="board-accept-gate-") as temporary:
        with tarfile.open(archives["linux-x86_64"], "r:gz") as candidate:
            candidate.extractall(temporary, filter="data")
        script, = Path(temporary).glob("*/acceptance/release_gate.py")
        command = [sys.executable, "-B", str(script), "--evidence", str(evidence)]
        for platform, path in archives.items():
            command.extend(["--archive", f"{platform}={path}"])
        result = subprocess.run(command, text=True, stdout=subprocess.PIPE, check=False)
        write_json(output, json.loads(result.stdout))
        return result.returncode
