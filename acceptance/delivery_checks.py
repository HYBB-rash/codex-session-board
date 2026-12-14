import re
from pathlib import PurePosixPath


CONTENTS = "delivery-archive-contents"
EXCLUSIONS = "delivery-archive-exclusions"
INTEGRITY = "delivery-archive-integrity"
DELIVERY_CHECKS = {CONTENTS, EXCLUSIONS, INTEGRITY}

OFFICIAL_RUNTIME = {
    "bin/codex-enhancer.js", "runtime/preload.js", "official/inject.js",
    "extensions/desktop/world.browser.js", "installer/official/board.js",
    "installer/official/attach.js", "installer/official/launch.js",
    "installer/official/control.js", "installer/official/document.js",
    "installer/official/connection-owner.js", "installer/official/host-integrity.js",
    "installer/official/windows-shortcut.js",
    "installer/official/mac-network.js", "installer/official/mac-process.js",
    "installer/official/linux-host.js", "installer/official/mac-host.js", "installer/official/windows-host.js",
}
REQUIRED_FILES = {
    ".codex-plugin/plugin.json", ".mcp.json", "README.md", "INSTALL.md",
    "acceptance/board-fixture.mjs", "acceptance/candidate-map.json",
    "acceptance/check-candidate.mjs",
    "acceptance/public-operations.test.mjs", "acceptance/board-interaction.test.mjs", "acceptance/release_gate.py",
    "acceptance/release_identity.py", "acceptance/delivery_checks.py",
    "scripts/package-install.md", "dist/bin/codex-session-board.js",
    *(f"dist/{entry}" for entry in OFFICIAL_RUNTIME),
    "dist/board-assets/board-operations.json", "dist/board-assets/board.js",
    "dist/board-assets/board.svg", "dist/board-assets/index.html",
    "dist/board-assets/manifest.webmanifest", "dist/board-assets/mcp.html",
    "dist/board-assets/sw.js", "dist/board-assets/version.txt",
    "dist/compat/entrypoints.test.js", "dist/migration/legacy.test.js",
    "dist/migration/legacy.js", "dist/migration/retirement.js", "dist/migration/retirement-guard.js",
    "scripts/session-retirement.md", "scripts/session-retirement.zh.md",
    "acceptance/archive-undo-receipt.test.mjs", "acceptance/archive-reconciliation.test.mjs",
    "acceptance/cloud-blocker-race.test.mjs", "acceptance/cloud-obligations.mjs",
    "acceptance/session-assets.test.mjs", "acceptance/board-interaction-publishing.mjs",
    "dist/extensions/discovery.test.js", "dist/runtime/board/observation.test.js",
}
DELIVERY_DOCS = {
    "session-board-host-tasks.md", "session-board-native-checkpoint.md",
    "session-board-typescript-acceptance.md",
}
SOURCE_IMAGES = {"src/ui/assets/move-dragon.webp"}
LIVE_ACCEPTANCE_PATH = ("acceptance", "live")
FORBIDDEN_PATHS = {
    "state", "logs", "screenshots", "node_modules", "cache", "caches", ".cache", "__pycache__",
    "codex-home", "user-data", ".git", "config.json", "records.json", "ledger.json",
    "server.json", "credentials.json", "scan-progress.json",
}
FORBIDDEN_FILE = re.compile(
    r"(?:^\.env(?:\.|$)|\.sqlite[23]?(?:-(?:wal|shm|journal))?$|\.db(?:-(?:wal|shm|journal))?$"
    r"|\.(?:jsonl|ndjson|log|pyc|pyo|png|jpe?g|webp)$)", re.IGNORECASE,
)


RETIRED_RUNTIME = re.compile(
    r"^(?:src|dist)/(?:extensions/(?:session-authority/(?:ports/)?)?todo(?:[./-]|$)"
    r"|installer/(?:todo-native|official/todo\.)|composer/contract\.|runtime/composer-access\."
    r"|runtime/board/(?:composer-(?:access|example)|todo-composer)\.|ui/(?:.*/)?todo)", re.IGNORECASE,
)


def unexpected_entry(name):
    parts = PurePosixPath(name).parts
    if RETIRED_RUNTIME.match(name) or parts[:2] == LIVE_ACCEPTANCE_PATH:
        return True
    if set(piece.lower() for piece in parts) & FORBIDDEN_PATHS:
        return True
    if FORBIDDEN_FILE.search(parts[-1]) and name not in SOURCE_IMAGES:
        return True
    if len(parts) == 1:
        return name not in {
            "acceptance", "scripts", "src", "dist", "docs", ".codex-plugin", ".mcp.json",
            "README.md", "INSTALL.md", "release.json", "package.json", "package-lock.json",
            "tsconfig.json", "biome.json",
        }
    if parts[0] == ".codex-plugin":
        return name != ".codex-plugin/plugin.json"
    if parts[0] == "docs":
        return len(parts) != 2 or parts[1] not in DELIVERY_DOCS
    return parts[0] not in {"acceptance", "scripts", "src", "dist"} or any(
        part.startswith(".") for part in parts[1:]
    )


def delivery_checks(archive_path, expected_digest, files, members, documented_migration):
    missing = sorted(REQUIRED_FILES - files.keys())
    content_issues = []
    if missing:
        content_issues.append("缺少 " + ", ".join(missing))
    if files.get("INSTALL.md") != files.get("scripts/package-install.md"):
        content_issues.append("随包安装说明与源说明不一致")
    if not documented_migration:
        content_issues.append("随包说明缺少迁移和回退命令")
    unexpected = sorted(name for name in members if unexpected_entry(name))
    receipt = archive_path.with_name(archive_path.name + ".sha256")
    expected = f"{expected_digest}  {archive_path.name}"
    try:
        checksum_ok = (
            receipt.is_file() and not receipt.is_symlink()
            and receipt.read_text(encoding="utf-8").rstrip("\n") == expected
        )
    except (OSError, UnicodeError):
        checksum_ok = False
    return {
        CONTENTS: "。".join(content_issues),
        EXCLUSIONS: "归档含有意外或禁止的路径 " + ", ".join(unexpected) if unexpected else "",
        INTEGRITY: "" if checksum_ok else "缺少匹配的发行 SHA256 清单 " + receipt.name,
    }
