from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", *args], timeout=30)


def snapshot(baseline, patch_digest, task_id):
    if not re.fullmatch("[0-9a-f]{40}", baseline) or not re.fullmatch("[0-9a-f]{64}", task_id):
        raise ValueError("Invalid maintenance identity")
    if git("rev-parse", "HEAD").decode().strip() != baseline:
        raise ValueError("Verification checkout changed")
    tree = git("write-tree").decode().strip()
    diff = git("diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-renames", baseline, tree, "--")
    if not diff or sha256(diff).hexdigest() != patch_digest:
        raise ValueError("Staged snapshot differs from the independently reviewed patch")
    files = git("diff", "--name-status", "-z", "--no-renames", baseline, tree, "--").decode().split("\0")[:-1]
    native = "src/extensions/desktop/native-modules.ts"
    legacy = "src/extensions/desktop/world.ts"
    profiles = "src/extensions/desktop/fedora-profiles.ts"
    paths = set(files[1::2])
    scopes = ({native}, {legacy}, {legacy, "src/runtime/sidebar-tasks.ts"},
              {profiles}, {native, profiles})
    if paths not in scopes or any(code != "M" for code in files[::2]):
        raise ValueError("Out-of-scope maintenance tree")
    stamp = int(git("show", "-s", "--format=%ct", baseline))
    return tree, {"baseline": baseline, "tree": tree, "patchSha256": patch_digest,
                  "taskId": task_id, "archiveMtime": stamp}


def main(baseline, patch_digest, task_id, output):
    tree, origin = snapshot(baseline, patch_digest, task_id)
    version = json.loads(git("show", f"{tree}:package.json"))["version"]
    builder = runpy.run_path(str(Path(__file__).resolve().parents[1] / "board-candidate.py"))
    builder["build_snapshot"](Path.cwd(), tree, f"{version}-p1.{patch_digest[:12]}",
                              Path(output).resolve(), False, origin)


if __name__ == "__main__":
    main(*sys.argv[1:])
