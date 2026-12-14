"""Exercise a built kit in a private synthetic filesystem, never an existing installation."""
import argparse
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import sqlite3
import subprocess
import sys

from build import build
from files import directory, require
from fixtures.layouts import board, EXCLUDED, generate, put, THREAD


KILL_DURING_PUBLISH = '''
import os, runpy, signal, sys
written = 0
def interrupt(event, args):
    global written
    if event == 'open' and isinstance(args[0], str) and '.enhancer-recovery-' in args[0] and args[2] & os.O_EXCL:
        written += 1
        if written == 2:
            if os.name == 'nt':
                os._exit(86)
            os.kill(os.getpid(), signal.SIGKILL)
sys.addaudithook(interrupt)
app = sys.argv.pop(1)
runpy.run_path(app, run_name='__main__')
'''


def checksum(data):
    return sha256(data).hexdigest()


def unchanged_tree(root):
    values = {}
    for path in sorted(root.rglob('*')):
        if path.is_symlink():
            value = os.readlink(path)
        elif path.is_dir():
            value = 'directory'
        else:
            value = checksum(path.read_bytes())
        values[path.relative_to(root).as_posix()] = value
    return values


def extra_layouts(tree, paths):
    parent = tree / 'home/alice/.local/share/codex-enhancer'
    for name in ('preview', 'cloud-board-trial', 'official', 'preview.pre-official-rpm.1'):
        state = parent / name / 'state'
        board(state, 'alice', name, 'normal')
        put(state / 'session-board/board-offline.json', {'accountKey': 'fixture', 'cachedAt': 1, 'data': {}})
        paths['archive-' + name] = state


def check_bytes(report, state, host, restored):
    payload = restored / 'isolated'
    for item in report['members']:
        tag, name = item['name'].split('/', 1)
        original = (host if tag == 'host' else state / 'session-board') / name
        copy = (payload / item['name']).read_bytes()
        require(original.read_bytes() == copy and checksum(copy) == item['sha256'], 'content-difference')
        require(EXCLUDED.encode() not in copy, 'excluded-material-exported')
    for kind in ('records', 'cloud-records'):
        rows = json.loads((payload / 'board' / (kind + '.json')).read_bytes())
        require(len(rows) == 1 and list(next(iter(rows.values()))) == [THREAD], 'business-key-mismatch')
    if (payload / 'board/status.sqlite3').is_file():
        private = restored.parent / 'readback'
        private.mkdir(mode=0o700)
        for name in ('status.sqlite3', 'status.sqlite3-wal'):
            shutil.copyfile(payload / 'board' / name, private / name)
        with closing(sqlite3.connect(private / 'status.sqlite3')) as db:
            require(db.execute('SELECT id, note FROM notes').fetchall() == [(THREAD, 'committed via WAL')],
                    'wal-content-mismatch')


class Drill:
    def __init__(self, root):
        self.root = root.absolute()
        directory(self.root.parent, owned=False)
        self.root.mkdir(mode=0o700)
        directory(self.root, private=True)
        self.kit = self.root / 'kit.pyz'
        self.digest = build(self.kit)
        self.calls = 0

    def run(self, *args, expected=0, interrupt=False):
        self.calls += 1
        start = [sys.executable, '-I', '-B']
        if interrupt:
            start.extend(['-c', KILL_DURING_PUBLISH])
            expected = 86 if os.name == 'nt' else -signal.SIGKILL
        result = subprocess.run([*start, self.kit, *args], capture_output=True, cwd=self.root,
                                env={**os.environ, 'HOME': str(self.root), 'USERPROFILE': str(self.root)})
        require(result.returncode == expected, f'{args[0]} returned {result.returncode}, expected {expected}')
        if not interrupt:
            report = json.loads(result.stderr if expected == 1 else result.stdout)
            require(report.get('cutover', False) is False, 'unexpected-activation')
            return report

    def interrupt(self, operation, folder, destination, *args):
        before = set(folder.glob('.enhancer-recovery-*'))
        self.run(operation, *args, interrupt=True)
        delta = set(folder.glob('.enhancer-recovery-*')) - before
        require(len(delta) == 1 and not destination.exists(), 'published-after-interruption')
        stage = delta.pop()
        require(len(unchanged_tree(stage)) >= 3, 'no-data-staged')
        initial = unchanged_tree(stage)
        result = self.run(operation, *args)
        require(initial == unchanged_tree(stage) and self.run(operation, *args) == result, 'repeat-failed')
        return result

    def exercise(self, name, state, other):
        folder = self.root / name
        folder.mkdir(mode=0o700)
        host = self.root / 'source/home' / name / '.codex'
        extra = ['--host', host] if name in ('alice', 'bob') else []
        report = self.run('inventory', state, *extra)
        vault = folder / 'backup'
        restored = folder / 'detached'
        choice = self.interrupt('backup', folder, vault, state, vault, *extra)
        pin = ['--sha256', choice['sha256']]
        require(choice['pending'] == 1 and choice == self.run('verify', vault, *pin), 'pending-write-or-pin')
        diff = self.run('diff', vault, other, *pin, expected=2)
        require(diff['identity'] == 'separate-installations' and 'board/records.json' in diff['conflict'], 'identity')
        self.run('restore', vault, other, *pin, expected=1)
        self.run('restore', vault, restored, '--sha256', '0' * 64, expected=1)
        result = self.interrupt('restore', folder, restored, vault, restored, *pin)
        require(result == self.run('verify', restored, '--kind', 'restore', '--sha256', result['sha256']), 'readback')
        check_bytes(report, state, host, restored)
        require(json.loads((restored / 'manifest.json').read_bytes())['inventory'] == report, 'index-difference')
        damaged = folder / 'damaged'
        shutil.copytree(vault, damaged)
        file = damaged / 'isolated/board/records.json'
        file.rename(folder / 'removed-member')
        self.run('verify', damaged, *pin, expected=1)
        put(file, {})
        self.run('verify', damaged, *pin, expected=1)
        (damaged / 'manifest.json').write_bytes(b'{')
        self.run('restore', damaged, folder / 'invalid', *pin, expected=1)
        require(not (folder / 'invalid').exists(), 'restored-damaged-snapshot')
        return dict(layout=name, files=result['files'], bytes=result['bytes'], pending=result['pending'])

    def main(self):
        tree = self.root / 'source'
        paths = generate(tree)
        extra_layouts(tree, paths)
        before = unchanged_tree(tree)
        rpm = self.run('inspect', paths.pop('system'))
        require(rpm['phase'] == 'installed' and rpm['kind'] == 'fedora-system', 'rpm-proof')
        evidence = [self.exercise(name, path, paths['bob' if name == 'alice' else 'alice'])
                    for name, path in paths.items()]
        require(unchanged_tree(tree) == before, 'synthetic-source-was-modified')
        for fault in ('foreign', 'missing', 'corrupt', 'mismatch', 'interrupted'):
            cases = generate(self.root / fault, fault)
            rpm = self.run('inspect', cases['system'])
            require(rpm.get('phase') == ('removing' if fault == 'interrupted' else None), 'rpm-fault')
            for kind in ('preview', 'mac-bundle', 'mac-metadata'):
                report = self.run('inspect', cases[kind])
                if fault != 'interrupted':
                    require(report['kind'] == 'copy' and report['issues'], 'copy-fault')
                elif kind != 'preview':
                    require('check:.mac-copy' in report['issues'], 'incomplete-mac-transaction')
        result = dict(scope='synthetic-only', system=platform.system(), python=platform.python_version(),
                      sqlite=sqlite3.sqlite_version, kitSha256=self.digest, subprocesses=self.calls,
                      abruptExits=2 * len(paths), unchangedSourceEntries=len(before), cases=evidence)
        put(self.root / 'result.json', json.dumps(result, indent=2) + '\n')
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('new_root', type=Path)
    print(json.dumps(Drill(parser.parse_args().new_root).main(), indent=2))
