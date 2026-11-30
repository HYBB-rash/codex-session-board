import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import model
from release_identity import BASELINE, contract_at, fingerprint, source_files, tree_files


ACCEPTANCE = Path(__file__).resolve().parent
ROOT = ACCEPTANCE.parent
RUNTIME = [
    ["active", "inProgress", [], "in_progress"],
    ["systemError", "inProgress", [], "blocked"],
    ["idle", "failed", [], "blocked"],
    ["idle", "interrupted", [], "blocked"],
    ["idle", "completed", [], "review"],
    ["notLoaded", "", [], None],
    ["active", "completed", [], None],
    ["idle", "inProgress", [], None],
    ["active", "inProgress", ["waitingOnApproval"], "blocked"],
    ["active", "inProgress", ["waitingOnUserInput"], "blocked"],
]


def read_json(name):
    return json.loads((ACCEPTANCE / name).read_bytes())


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_lock():
    contract = contract_at(ROOT)
    require(contract["states"] == [list(state) for state in model.STATE_LABELS], "状态名称或顺序不符")
    return contract


def snapshot(flow):
    return {field: getattr(flow, field) for field in ("state", "manual", "note", "version")}


def export_model():
    graph = model.reachable_paths()
    traces = []
    counts = {"actions": 0, "restarts": 0, "views": 0}
    require(len(graph) == 40 and len(set(model.EVENTS)) == 13, "冻结模型图规模不符")
    require(len({origin.key() for origin, _ in graph}) == 40, "冻结模型起点发生重复")
    for origin, path in graph:
        for event in model.EVENTS:
            current = model.Flow()
            steps = []
            for action in (*path, event):
                current = current.step(action)
                steps.append({"event": action, "expected": snapshot(current)})
                counts["actions"] += 1
                counts["restarts"] += action == "restart"
                counts["views"] += action == "view"
            traces.append({"path": path, "event": event, "origin": origin.key(), "steps": steps})
    require(len(traces) == 520, "冻结模型边数不符")
    require(counts == {"actions": 1417, "restarts": 40, "views": 40}, "冻结模型操作数不符")
    return {
        "states": model.STATE_LABELS,
        "runtime": RUNTIME,
        "initial": snapshot(model.Flow()),
        "traces": traces,
        **counts,
    }


def run_adapter(payload, node):
    with tempfile.TemporaryDirectory(prefix="board-acceptance-") as directory:
        fixture = Path(directory, "model.json")
        fixture.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        execution = subprocess.run(
            [node, str(ACCEPTANCE / "typescript-adapter.mjs"), fixture.as_uri()],
            text=True, capture_output=True, cwd=ROOT, timeout=120, check=False,
        )
    require(execution.returncode == 0, execution.stderr.strip() or "TypeScript 适配器未完成")
    results = json.loads(execution.stdout)
    require(isinstance(results, list) and results, "适配器缺少结构化结果")
    ids = {row["id"] for row in results}
    require(len(ids) == len(results), "适配器结果重复")
    require(all(row["status"] in {"pass", "fail"} for row in results), "适配器结果状态无效")
    return [{"id": "frozen_requirements_and_model", "status": "pass"}, *results]


def validate_model_bindings(contract, results):
    evidence = read_json("typescript-evidence.json")
    require(evidence["baseline"] == BASELINE, "逐项映射的上游提交不符")
    bindings = evidence["requirements"]
    require(
        list(bindings) == [item["id"] for item in contract["requirements"]],
        "逐项映射须按冻结契约覆盖所有 ID",
    )
    actual = {row["id"]: row for row in results}
    linked = {check for item in bindings.values() for check in item.get("checks", [])}
    require(linked == set(actual), "自动结果缺失、未绑定或出现未登记检查")
    for identifier, item in bindings.items():
        missing = item["missing"]
        require(missing and item["sources"], f"{identifier} 缺少取证范围或待验证原因")


def main():
    if "--model-only" not in sys.argv[1:]:
        from release_gate import main as release
        return release()
    parser = argparse.ArgumentParser(description="在隔离夹具中重放冻结契约")
    parser.add_argument("--node", default="node")
    parser.add_argument("--model-only", action="store_true")
    args = parser.parse_args()
    try:
        contract = verify_lock()
        results = run_adapter(export_model(), args.node)
        source_fingerprint = fingerprint(source_files(ROOT))
        runtime_fingerprint = fingerprint(tree_files(ROOT, ["dist/extensions"], lambda _: True))
        validate_model_bindings(contract, results)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(json.dumps({"releaseReady": False, "error": str(error)}, ensure_ascii=False))
        return 2
    automated = all(row["status"] == "pass" for row in results)
    report = {
        "contract": contract["contract_id"],
        "baseline": BASELINE,
        "sourceFingerprint": source_fingerprint,
        "runtimeFingerprint": runtime_fingerprint,
        "automatedModelPassed": automated,
        "releaseReady": False,
        "checks": results,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if automated else 2


if __name__ == "__main__":
    sys.exit(main())
