import argparse
import hashlib
import json
import re
import subprocess
import tarfile
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BASE = 'f144a4e85dd98b096225b8a403628085539c1999'
REPORT = 'b84d604672e7859c31f5aaf821c67934a9654258'
VERSION = '1.0.23'
RELEASES = {
    'linux-x86_64': 'b0247b4ec29c4c3b2afccb76d17e372963406c591edf70d6cbf4eb54df2b3f95',
    'macos-arm64': 'cff9c9a02777177ddedb307704393278c984b735420c3ab06581af95f7b1810f',
    'windows-x64': None,
}
HOSTS = {
    'linux-x86_64': ('26.1209.21633-1', '26.1209.22210-1', '26.1209.32028-1'),
    'macos-arm64': ('26.1209.41427', None, '26.1209.41428'),
    'windows-x64': ('26.1120.6357.0', None, '26.1120.6358.0'),
}
RULES = [
    ('A', r'scripts/(install-copy|install-in-place|launch|uninstall)\.sh|src/installer/(launch(\.test)?|in-place-bootstrap|in-place/bootstrap)\.ts|src/runtime/main\.ts', 'copy launch, system bootstrap and Electron main'),
    ('AD', r'src/installer/(mac/(copy|integrity|copy-signature)|in-place/(archive|control|index|registration|watcher)|install|copy|startup-archive|status)(\.test)?\.ts', 'remove install and patch, extract old proof and recovery only'),
    ('D', r'src/installer/(restore|in-place/receipt)\.ts|acceptance/live/mac-copy-accept.py', 'legacy receipts and isolated recovery'),
    ('AC', r'src/installer/(asar(\.test)?|test-support/archive)\.ts|src/runtime/ipc/guard(\.test)?\.ts', 'drop archive mutation or legacy IPC, preserve reading and revocation tests'),
    ('ABCD', r'src/installer/(in-place/target|mac/signing|mac/plist|constants|paths|system-files|release/store)(\.test)?\.ts|src/bin/codex-enhancer.ts', 'remove old entry and writes, split discovery, shared checks and separate recovery'),
    ('BD', r'src/installer/official/linux-(install|migration)\.ts|acceptance/live/(board-accept|collect_evidence)\.py', 'independent entry, inventory prior installations and receipts'),
    ('B', r'src/(bin/.*|installer/(official|release)/.*|installer/detect\.ts|node-env.d.ts|compat/service/.*|runtime/(registry.*|board/(broker.*|authority/(storage.*|ports/host\.ts)))|ui/(plugin-update\.ts|entry/official/.*)|extensions/(desktop/(connection|world)|session-authority/task-store)\.ts)', 'host, transport, packaging or capability negotiation'),
    ('B', r'(package(-lock)?\.json|\.mcp.json|\.codex-plugin/plugin.json|\.github/workflows/windows-launch.yml|scripts/(install.sh|package.*|board-candidate.py|build.mjs|emit-node.mjs|test.mjs|npm-install.mjs|check-session-boundary.*)|acceptance/((test_)?release.*|delivery_checks.py|candidate-map.json|check-candidate.mjs|fedora-.*|live/(fedora-.*|sidebar/run-.*|sidebar/native-(cold-restart|navigation-stop|peer).*|composer/run-.*)|shared-ledger.*|board-fixture.*))', 'entry, candidate gate, harness or build contract'),
    ('B', r'(README.md|acceptance/README.md|src/(installer/|runtime/|bin/)?README.*|docs/(architecture|subsystems/desktop-requests).*)', 'current guidance and ownership'),
    ('C', r'.*', 'preserve outside migration scope, including historical evidence'),
]


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()


def inventory():
    for name in git('ls-tree', '-r', '--name-only', BASE).splitlines():
        for category, rule, responsibility in RULES:
            if re.fullmatch(rule, name):
                yield name, category, responsibility
                break


def verify(directory, target, expected):
    root = f'session-board-{VERSION}-{target}'
    package = directory / f'{root}.tar.gz'
    if expected is None:
        if package.exists():
            raise ValueError('P0 did not have a Windows delivery target')
        return
    with tarfile.open(package) as archive:
        raw = archive.extractfile(f'{root}/release.json').read()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError(f'unexpected {target} manifest')
        manifest = json.loads(raw)
        members = {member.name: member for member in archive if member.isfile()}
        declared = {f"{root}/dist/{row['path']}": row['sha256'] for row in manifest['files']}
        if set(declared) != {name for name in members if name.startswith(f'{root}/dist/')}:
            raise ValueError('unexpected runtime files')
        for name, digest in declared.items():
            with archive.extractfile(members[name]) as source:
                if hashlib.file_digest(source, 'sha256').hexdigest() != digest:
                    raise ValueError(name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--archives', type=Path)
    parser.add_argument('--files', action='store_true')
    args = parser.parse_args()
    if json.loads(git('show', f'{BASE}:package.json'))['version'] != VERSION:
        raise ValueError('wrong baseline version')
    files = list(inventory())
    if args.files:
        for row in files:
            print(*row, sep='\t')
        return
    if args.archives:
        for target, digest in RELEASES.items():
            verify(args.archives, target, digest)
    print(json.dumps({
        'commit': BASE, 'version': VERSION, 'sinceReport': git('diff', '--name-only', REPORT, BASE).splitlines(),
        'files': dict(Counter(category for _, category, _ in files)), 'manifestSha256': RELEASES,
        'artifactsChecked': bool(args.archives),
        'hostCases': {name: {'installedOrRecorded': n, 'upgradeSample': later,
                            'syntheticRejected': unknown, 'upgradeProved': False}
                      for name, (n, later, unknown) in HOSTS.items()},
    }, indent=2))


if __name__ == '__main__':
    main()
