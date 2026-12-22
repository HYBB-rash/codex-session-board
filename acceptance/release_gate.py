import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import subprocess
import sys

from delivery_checks import DELIVERY_CHECKS
from release_identity import (
    PLATFORMS, evidence_file, identify, json_file, need, sha256,
)


ROOT = Path(__file__).resolve().parents[1]
MAX_AGE = timedelta(days=30)
WINDOW_ASSERTIONS = (
    "原版冷启动无调试与增强。签名、官方文件、原生入口、默认资料、登录和沙箱保持原样。",
    "增强入口只启动唯一已核实构建，既有普通实例、重复入口和旧回执均不误接或误杀。",
    "核对进程创建身份、仅 IPv4 回环监听及真实连接两端。双栈、换主、错框架与误连被拒。",
    "侧栏和桥接真实挂载，账号无副作用读回。核对原生首发、项目、工作树、远程连接及跨窗口写入隔离。",
    "导航、断线、控制器异常退出和宿主退出后撤权、释放并重建，完全退出后调试端口消失。",
    "同一原装宿主 N 升级至 N+1 后重验构建、连接、入口与业务。未知构建拒绝调试，原版可用。",
    "独立恢复旧数据，证明旧写端停写。验证运行时更新与回退、卸载保持业务记录与官方资源。",
)
PLATFORM_ASSERTIONS = {
    "linux-x86_64": "官方签名 RPM、SELinux enforcing、Wayland 和 X11，普通用户与社区版并存，验回官方图标。",
    "macos-arm64": "Apple Silicon 原版签名及权限，独立启动器、启动参数丢失、双栈可见性和重连。",
    "windows-x64": "原生 Windows 11 x64 注册、别名与快捷方式，SID、登录会话、盘符及 UNC 边界，NTFS 双控制器仅一个胜者。",
}
INSTALLATION_ASSERTIONS = {
    ("official-window", platform): (*WINDOW_ASSERTIONS, extra)
    for platform, extra in PLATFORM_ASSERTIONS.items()
}


def check_platforms(check):
    for platform in PLATFORMS:
        if check == platform.split('-')[0] + '-delivery':
            return (platform,)
    return tuple(PLATFORMS)


ACCEPTANCE_TEST_FILES = {
    "acceptance/shared-session-records.test.mjs": {
        "process-records": "session commits arbitrate across processes and preserve unrelated execution records",
        "process-projects": "project intents arbitrate across processes and preserve other accounts",
    },
    "acceptance/shared-ledger.test.mjs": {
        "process-ledger": "independent desktop and official processes arbitrate one disk ledger and isolate accounts",
    },
    "acceptance/local-host-commits.test.mjs": {
        "process-race": "two local services race from the same legacy revision and read back one decision",
        "process-crash": "a crash after publication allows only readback of the original edit across visits",
        "process-replacement": "a lost receipt cannot be confirmed through a replaced ledger",
    },
    "acceptance/public-operations.test.mjs": {
        "mcp-shared-board-state": "MCP App and the web page read each other's saved board state",
        "mcp-real-revisions": "MCP saves use the live state and input revisions across HTTP",
        "mcp-inline-app-resources": "the MCP resource bundles its SDK and styles without linked scripts or frames",
        "manual-follow-up-recovery": "new-input notices survive incomplete observations and clear only on manual confirmation",
        "manual-change-history": "manual confirmations append durable change records and rejected saves leave them alone",
        "automatic-change-history": "passive phase changes leave legacy sections and stored notes intact",
        "disabled-titles-preserve-save": "disabling title sync still saves state and never renames",
        "launcher-passes-arguments-directly": "the client launcher passes the argument array without a shell",
        "loopback-token-rejects-untrusted-writes": "only loopback and same-origin token-authorized writes reach the board",
    },
    "acceptance/archive-undo-receipt.test.mjs": {
        f"cloud-undo-work-{route}-{receipt}": (
            f"work {route} recovers after native Undo with a {receipt} receipt"
        ) for route in ("board", "sidebar") for receipt in ("delivered", "lost")
    },
    "acceptance/archive-reconciliation.test.mjs": {
        f"cloud-legacy-{operation}": (
            f"explicit history settles a legacy {operation} superseded across official app launches"
        ) for operation in ("archive", "restore")
    },
    "acceptance/board-interaction.test.mjs": {
        **{f"published-{issues}": (
            f"the subscribed board and sidebar keep 33 healthy sessions through both SSH barriers with {issues} independent failures"
        ) for issues in (0, 3)},
        **{f"attention-{view}": (
            f"{view} follows confirmed Codex attention and preserves Work moves and failed edits"
        ) for view in ("board", "sidebar")},
        "title-drag-control-isolation": "dragging the card title suppresses preview and navigation without disabling nearby controls",
    },
}
ACCEPTANCE_TESTS = {
    identifier: {"file": file, "test": name}
    for file, tests in ACCEPTANCE_TEST_FILES.items()
    for identifier, name in tests.items()
}
TAP_TEST = re.compile(r"^(ok|not ok) \d+ - (.+)$")
TAP_DIRECTIVE = re.compile(r" # (SKIP|TODO)(?:\s.*)?$", re.IGNORECASE)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def acceptance_scope_at(root):
    candidate = json_file(root / "acceptance/candidate-map.json")
    checks = candidate.get("goal_checks")
    need(isinstance(checks, dict) and checks, "候选清单缺少现场验收范围")
    node_tests = dict(ACCEPTANCE_TESTS)
    for name, reference in candidate["evidence"].items():
        if "test" not in reference:
            continue
        need(name not in node_tests, f"自动检查重复 {name}")
        node_tests[name] = reference
    for mode in ("notice", "directory", "failed publication", "rollback after failure"):
        node_tests[f"placement-{mode.replace(' ', '-')}"] = {
            "file": "src/extensions/discovery.test.ts",
            "test": f"a confirmed turn waits for takeover readback before allowing new writes: {mode}",
        }
    for state in ("in_progress", "review", "blocked"):
        node_tests[f"replacement-branch-{state}"] = {
            "file": "src/extensions/title-sync.test.ts",
            "test": f"a replacement branch remains present and opens as {state} without the old turn",
        }
    for version in (2, 4, 7, 8):
        node_tests[f"historical-v{version}"] = {
            "file": "src/extensions/discovery.test.ts",
            "test": f"an older false interruption at v{version} needs the same input, official branch and durable completion",
        }
    providers = {"gate-tests", *node_tests, *DELIVERY_CHECKS}
    need(len(providers) == 1 + len(node_tests) + len(DELIVERY_CHECKS), "自动检查入口重复")
    return tuple(checks), node_tests


def execute(root, command, timeout=180):
    return subprocess.run(command, cwd=root, text=True, capture_output=True, check=False, timeout=timeout)


def tap_results(output):
    for line in output.splitlines():
        match = TAP_TEST.fullmatch(line)
        if match:
            outcome, name = match.groups()
            directive = TAP_DIRECTIVE.search(name)
            if directive:
                yield name[:directive.start()], "skip"
            else:
                yield name, "pass" if outcome == "ok" else "fail"


def board_browser_diagnostics(path, process):
    if path.name != "board-interaction.test.mjs":
        return
    for output in (process.stdout, process.stderr):
        if isinstance(output, bytes):
            output = output.decode("utf-8", errors="replace")
        for row in (output or "").splitlines():
            line = row.removeprefix("# ")
            if len(line) > 4096 or not line.startswith('{"phase":"board-browser",'):
                continue
            try:
                event = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if event.get("phase") == "board-browser" and text(event.get("test")) and text(event.get("reason")):
                yield line


def node_results(root, node, requested, tests):
    groups = {}
    for identifier in sorted(requested & tests.keys()):
        reference = tests[identifier]
        file = Path(reference["file"])
        if reference["file"] in {*ACCEPTANCE_TEST_FILES, "acceptance/session-assets.test.mjs",
                                 "acceptance/cloud-blocker-race.test.mjs"}:
            compiled = root / file
        else:
            need(not file.is_absolute() and file.is_relative_to("src") and ".." not in file.parts, "Node 测试源码路径无效")
            compiled = root / "dist" / file.relative_to("src").with_suffix(".js")
        groups.setdefault(compiled, []).append((reference["test"], identifier))
    records = {}
    errors = []
    for path, required in groups.items():
        try:
            process = execute(root, [node, "--test", "--test-reporter=tap", str(path)])
        except subprocess.TimeoutExpired as error:
            event = next(board_browser_diagnostics(path, error), None)
            if event:
                raise ValueError(f"{error}: {event}") from error
            raise
        native = {}
        for test, status in tap_results(process.stdout):
            need(test not in native, f"重复的 Node 断言结果 {test}")
            native[test] = status
        for test, identifier in required:
            records[identifier] = native.get(test, "fail")
            if test not in native:
                errors.append(f"Node 测试缺少断言 {test}")
        if process.returncode:
            errors.append(f"Node 测试失败 {path.relative_to(root)}")
            errors.extend(board_browser_diagnostics(path, process))
    return records, errors


def delivery_results(identity):
    records = {}
    for identifier in DELIVERY_CHECKS:
        results = [
            item.get("deliveryChecks", {}).get(identifier)
            for item in identity["archives"].values()
        ]
        if any(results) or identity["archiveErrors"]:
            records[identifier] = "fail"
        elif len(results) == len(PLATFORMS) and all(result == "" for result in results):
            records[identifier] = "pass"
    return records


def automated_checks(root, node, node_tests):
    requested = set(node_tests) | {"gate-tests"}
    records = {}
    errors = []
    inventory = execute(root, [node, "acceptance/check-candidate.mjs"])
    if inventory.returncode:
        errors.append("候选清单无效 " + (inventory.stderr.strip() or inventory.stdout.strip())[-1000:])
    fixtures, suite_errors = node_results(root, node, requested, node_tests)
    records.update(fixtures)
    errors.extend(suite_errors)
    if "gate-tests" in requested:
        command = [sys.executable, "-B", "-m", "unittest", "discover", "-s", "acceptance", "-p", "test_release_gate.py"]
        process = execute(root, command)
        ran = re.search(r"^Ran ([1-9][0-9]*) tests? in ", process.stderr, re.MULTILINE)
        records["gate-tests"] = "pass" if process.returncode == 0 and ran and "skipped=" not in process.stderr else "fail"
    return records, errors


def index_runs(runs, scope_field, allowed):
    entries = {}
    need(isinstance(runs, list), f"现场凭证缺少 {scope_field} 实测记录")
    for entry in runs:
        scope = entry[scope_field], entry["platform"]
        need(scope in allowed, f"现场证据范围错误 {scope}")
        need(scope not in entries, f"现场记录重复 {scope}")
        entries[scope] = entry
    return entries


def evidence_entries(evidence, identity, checks):
    if evidence is None:
        return {}, {}
    need(evidence["schemaVersion"] == 1, "现场验收凭证格式版本不符")
    need(evidence["sourceSha256"] == identity["candidate"]["sourceSha256"], "候选源码改变，旧现场凭证失效")
    live_checks = {(check, platform) for check in checks for platform in check_platforms(check)}
    return (
        index_runs(evidence["runs"], "check", live_checks),
        index_runs(evidence.get("installationRuns", []), "mode", INSTALLATION_ASSERTIONS),
    )


def live_scope(entry, platform, release, now):
    host = entry["host"]
    need((host["os"], host["arch"]) == PLATFORMS[platform], "实测宿主平台与归档范围不符")
    for field in ("machine", "codexBuild"):
        need(text(host[field]), f"缺少实测宿主 {field}")
    need(text(entry["operator"]), "缺少现场验收人")
    need(
        all(entry.get(field) == release[field] for field in ("version", "archiveSha256", "runtimeSha256")),
        "现场凭证的发行版本、归档或运行文件指纹不符",
    )
    timestamp = datetime.fromisoformat(entry["observedAt"].replace("Z", "+00:00"))
    need(timestamp.utcoffset() is not None and now - MAX_AGE <= timestamp <= now, "现场凭证已过期、未注明时区或来自未来")


def live_assertion(entry, root):
    status = entry.get("status")
    if status in {"fail", "error", "skip"}:
        return "fail", entry.get("observation") or f"现场断言 {status}"
    need(status == "pass" and text(entry.get("observation")), "现场断言缺少通过结果或观察记录")
    artifacts = entry["artifacts"]
    need(isinstance(artifacts, list) and artifacts, "现场断言缺少原始附件")
    paths = set()
    for item in artifacts:
        path = evidence_file(root, item["path"])
        need(path not in paths and path.stat().st_size > 0, f"现场附件重复或为空 {item['path']}")
        need(sha256(path) == item["sha256"], f"现场附件 SHA256 不一致 {item['path']}")
        paths.add(path)
    return "pass", entry["observation"]


def live_results(entry, platform, release, root, now, count):
    pending = lambda reason: [("pending", reason)] * count
    if not release:
        return pending("缺少与候选匹配的该平台发行归档")
    if entry is None:
        return pending("缺少该平台现场断言")
    try:
        live_scope(entry, platform, release, now)
        items = {}
        need(isinstance(entry["assertions"], list), "现场记录缺少逐条断言")
        for item in entry["assertions"]:
            index = item["index"]
            need(type(index) is int and 1 <= index <= count and index not in items, "现场断言次序错误或重复")
            items[index] = item
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        return pending(str(error))
    result = []
    for index in range(1, count + 1):
        try:
            result.append(live_assertion(items[index], root) if index in items else ("pending", "缺少现场断言结果"))
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as error:
            result.append(("pending", str(error)))
    return result


def aggregate(statuses):
    if "fail" in statuses:
        return "fail"
    return "pass" if statuses and all(status == "pass" for status in statuses) else "pending"


def live_check_results(checks, entries, identity, evidence_root, now):
    rows = []
    for check in checks:
        live = {
            platform: live_results(
                entries.get((check, platform)), platform, identity["archives"].get(platform),
                evidence_root, now, 1,
            )[0]
            for platform in check_platforms(check)
        }
        rows.append({
            "id": check,
            "status": aggregate([result[0] for result in live.values()]),
            "live": {
                platform: {"status": result[0], "detail": result[1]}
                for platform, result in live.items()
            },
        })
    return rows


def installation_results(entries, archives, evidence_root, now):
    rows = []
    for (mode, platform), clauses in INSTALLATION_ASSERTIONS.items():
        live = live_results(entries.get((mode, platform)), platform, archives.get(platform),
                            evidence_root, now, len(clauses))
        assertions = [
            {"index": index, "assertion": clause, "status": status, "detail": detail}
            for index, (clause, (status, detail)) in enumerate(zip(clauses, live), start=1)
        ]
        rows.append({"mode": mode, "platform": platform, "status": aggregate([row["status"] for row in assertions]),
                     "assertions": assertions})
    return rows


def evaluate(checks, results, identity, evidence, evidence_root, now, errors=()):
    global_errors = list(errors)
    try:
        entries, installation_entries = evidence_entries(evidence, identity, checks)
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        entries, installation_entries = {}, {}
        global_errors.append(str(error))
    rows = live_check_results(checks, entries, identity, evidence_root, now)
    installations = installation_results(installation_entries, identity["archives"], evidence_root, now)
    complete = (
        not global_errors
        and not identity["archiveErrors"]
        and set(identity["archives"]) == PLATFORMS.keys()
        and results
        and all(status == "pass" for status in results.values())
        and all(row["status"] == "pass" for row in (*rows, *installations))
    )
    return {
        "schemaVersion": 1,
        **identity,
        "releaseReady": complete,
        "errors": global_errors,
        "automated": results,
        "checks": rows,
        "installations": installations,
    }


def archive_arguments(values):
    archives = {}
    for value in values:
        platform, separator, path = value.partition("=")
        need(separator and path and platform in PLATFORMS and platform not in archives, "归档须为唯一的 平台=文件")
        archives[platform] = Path(path).absolute()
    return archives


def main(argv=None):
    parser = argparse.ArgumentParser(description="核验当前构建、三平台验收包和现场证据")
    parser.add_argument("--node", default="node")
    parser.add_argument("--archive", action="append", default=[], metavar="PLATFORM=FILE")
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--identify", action="store_true")
    args = parser.parse_args(argv)
    try:
        checks, node_tests = acceptance_scope_at(ROOT)
        archives = archive_arguments(args.archive)
        identity = identify(ROOT, archives)
        if args.identify:
            print(json.dumps({"schemaVersion": 1, "releaseReady": False, **identity}, ensure_ascii=False, indent=2))
            return 2 if identity["archiveErrors"] else 0
        results, errors = automated_checks(ROOT, args.node, node_tests)
        need(identify(ROOT, archives) == identity, "验证期间候选实现、运行文件或归档发生变化")
        results.update(delivery_results(identity))
        path = args.evidence.absolute() if args.evidence else None
        evidence = json_file(path) if path else None
        evidence_root = path.parent.resolve() if path else ROOT
        report = evaluate(
            checks, results, identity, evidence, evidence_root,
            datetime.now(timezone.utc), errors,
        )
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as error:
        report = {"schemaVersion": 1, "releaseReady": False, "error": str(error)}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["releaseReady"]:
        return 0
    return 1 if report.get("error") or report.get("errors") or report.get("archiveErrors") or (
        "fail" in report.get("automated", {}).values()
    ) or any(
        row["status"] == "fail" for section in ("checks", "installations") for row in report.get(section, [])
    ) else 2


if __name__ == "__main__":
    sys.exit(main())
