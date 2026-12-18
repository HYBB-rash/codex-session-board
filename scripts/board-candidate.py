#!/usr/bin/env python3
import argparse
from datetime import datetime, timezone
from hashlib import file_digest
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from time import monotonic


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "state/acceptance/candidates"
PLATFORMS = ("linux-x86_64", "macos-arm64", "windows-x64")


def automated_report(process):
    report = json.loads(process.stdout)
    automated = report.get("automated", {})
    installations = report.get("installations", [])
    if (process.returncode != 2 or report.get("releaseReady") is not False
            or report.get("error") or report.get("errors") or report.get("archiveErrors")
            or set(report.get("archives", {})) != set(PLATFORMS)
            or {row["platform"] for row in installations} != set(PLATFORMS)
            or any(row["mode"] != "official-window" for row in installations)
            or not report.get("checks")
            or any(row["status"] != "pending" for row in [*report["checks"], *installations])
            or any(issue for release in report["archives"].values()
                   for issue in release["deliveryChecks"].values())
            or not automated or any(result != "pass" for result in automated.values())):
        raise ValueError(f"候选自动检查失败：{process.stdout or process.stderr}")
    return report


def build(ref, version, output, offline):
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}"],
        cwd=ROOT, text=True,
    ).strip()
    build_snapshot(ROOT, commit, version, output, offline, {"commit": commit})


def package_environment(provenance):
    if "archiveMtime" not in provenance:
        return None
    timestamp = int(provenance["archiveMtime"])
    options = f"--sort=name --mtime=@{timestamp} --numeric-owner --owner=0 --group=0"
    return {**os.environ, "TAR_OPTIONS": options}


def build_snapshot(repo, revision, version, output, offline, provenance):
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9_.-]+)?", version, re.ASCII):
        raise ValueError("版本格式无效")
    output.mkdir(parents=True, exist_ok=True)
    destination = output / version
    if destination.exists() or destination.is_symlink():
        raise ValueError(f"候选目录已存在：{destination}")
    with tempfile.TemporaryDirectory(prefix=".candidate-", dir=output) as temporary:
        stage = Path(temporary)
        source, delivery = stage / "source", stage / "delivery"
        source.mkdir()
        delivery.mkdir()
        checkout = stage / "source.tar"
        subprocess.run(["git", "archive", "-o", str(checkout), revision], cwd=repo, check=True)
        subprocess.run(["tar", "-xf", str(checkout), "-C", str(source)], check=True)
        checks, durations = {}, {}
        log_path = (output if "taskId" in provenance else delivery) / "build.log"
        try:
            with log_path.open("x", encoding="utf-8") as log:
                def checked(name, *command, env=None):
                    print(f"board-candidate: {name}", file=sys.stderr, flush=True)
                    print(f"\n[{name}]", file=log, flush=True)
                    start = monotonic()
                    subprocess.run(command, cwd=source, stdout=log, stderr=subprocess.STDOUT, check=True, env=env)
                    durations[name] = round((monotonic() - start) * 1000)
                    checks[name] = "pass"

                checked("dependencies", "npm", "ci", "--no-audit", "--no-fund",
                        *(["--offline"] if offline else ["--prefer-offline"]))
                checked("lint", "npm", "run", "lint")
                checked("node-and-build", "npm", "test")
                checked("public-tests", "node", "--test", "acceptance/public-operations.test.mjs",
                        "acceptance/board-interaction.test.mjs")
                checked("release-gate-tests", sys.executable, "-B", "-m", "unittest", "discover",
                        "-s", "acceptance", "-p", "test_release_gate.py")
                archives = {}
                for platform in PLATFORMS:
                    checked(f"package:{platform}", "node", "dist/bin/codex-enhancer.js", "package",
                            version, str(delivery), platform, env=package_environment(provenance))
                    archives[platform] = delivery / f"session-board-{version}-{platform}.tar.gz"
            print("board-candidate: automated gate", file=sys.stderr, flush=True)
            command = [sys.executable, "-B", "acceptance/release_gate.py"]
            for platform, archive in archives.items():
                command.extend(["--archive", f"{platform}={archive}"])
            start = monotonic()
            process = subprocess.run(command, cwd=source, capture_output=True, text=True, check=False)
            identity = automated_report(process)
            durations["automated-gate"] = round((monotonic() - start) * 1000)
            gate = delivery / "release-gate.json"
            gate.write_text(process.stdout, encoding="utf-8")
            checks["automated-gate"] = "pass"
        except (ValueError, subprocess.CalledProcessError) as error:
            if log_path.is_file():
                print("\n".join(log_path.read_text(encoding="utf-8").splitlines()[-65:]), file=sys.stderr)
            raise error
        if log_path.parent != delivery:
            log_path = log_path.rename(delivery / "build.log")
        with log_path.open("rb") as log:
            log_digest = file_digest(log, "sha256").hexdigest()
        with gate.open("rb") as stream:
            gate_digest = file_digest(stream, "sha256").hexdigest()
        manifest = {
            "schemaVersion": 1, **provenance, "version": version, "durationMs": durations,
            "builtAt": datetime.now(timezone.utc).isoformat(),
            "candidate": identity["candidate"],
            "archives": {platform: {**identity["archives"][platform], "file": archive.name}
                         for platform, archive in archives.items()},
            "checks": checks, "buildLog": log_path.name, "buildLogSha256": log_digest,
            "automatedReport": gate.name, "automatedReportSha256": gate_digest,
        }
        (delivery / "candidate.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        delivery.rename(destination)
    print(destination / "candidate.json")


def main():
    parser = argparse.ArgumentParser(description="从指定提交构建并核对三平台工程候选")
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("build")
    command.add_argument("--ref", required=True)
    command.add_argument("--version", required=True)
    command.add_argument("--output", type=Path, default=OUTPUT)
    command.add_argument("--offline", action="store_true", help="仅使用现有 npm 缓存")
    args = parser.parse_args()
    try:
        build(args.ref, args.version, args.output.resolve(), args.offline)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
