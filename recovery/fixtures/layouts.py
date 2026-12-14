"""Generate inert P0 layouts in a new private directory. No desktop or account required."""
import argparse
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import uuid

VERSION = '26.1209.21633'
ENTRY = '.vite/build/early-bootstrap.js'
LINK = '.codex-enhancer-link.json'
ORIGINAL = b'synthetic original archive'
PATCHED = b'synthetic alternate archive'
EXCLUDED = 'SYNTHETIC-DO-NOT-EXPORT'
FAULTS = ('normal', 'missing', 'corrupt', 'mismatch', 'foreign', 'interrupted')


def identity(name):
    return str(uuid.uuid5(uuid.NAMESPACE_OID, 'fixture/' + name))


THREAD = identity('thread')


def digest(data):
    return sha256(data).hexdigest()


def put(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(value, str):
        value = value.encode()
    if not isinstance(value, bytes):
        value = json.dumps(value, sort_keys=True).encode()
    with file.open('xb') as stream:
        stream.write(value)
    return digest(value)


def receipt(file, value, fault):
    put(file, b'{' if fault == 'corrupt' else value)


def board(state, owner, label, fault):
    account = json.dumps(['fixture-account', owner], separators=(',', ':'))
    scope = digest(account.encode())
    folder = state / 'session-board'
    row = {'note': owner + '/' + label, 'version': 1, 'inputVersion': 0}
    put(folder / 'config.json', {'taskState': 'host'})
    put(folder / 'records.json', {account: {THREAD: row}})
    put(folder / 'ledger.json', {account: {'archived': []}})
    put(folder / 'project-journal.json', {account: {'revision': 1, 'bindings': [], 'intents': []}})
    put(folder / 'legacy-binding.json', {'accountId': 'fixture-account', 'userId': owner, 'hosts': {}})
    put(folder / 'title-activation.json', {})
    put(folder / 'task-cache.json', {account: [{'id': THREAD, 'hostId': 'local'}]})
    put(folder / 'cloud-workspaces' / (scope + '.json'), True)
    put(folder / 'history-sync' / (scope + '.json'), {'cursor': 'partial'})
    put(folder / 'cloud-catalogues' / (scope + '.json'), {'revision': 1})
    put(folder / 'cloud-records.json', {scope: {THREAD: row}})
    change = {'kind': 'rename', 'title': 'pending', 'previousTitle': 'previous'}
    put(folder / 'cloud-writes.json', {scope: [{'receipt': identity(label), 'id': THREAD, 'change': change}]})
    put(folder / 'board-service.json', {'clientToken': EXCLUDED})
    put(folder / 'ledger.json.lock.sqlite', EXCLUDED)
    put(folder / 'unknown/data.bin', 'preserve for review')
    snapshot = folder / 'legacy-migration/snapshot'
    config = put(snapshot / 'config.json', {})
    receipt(snapshot / 'migration.json', dict(version=1, id=identity(owner + label),
            consistency='per_database', mainDatabase=False, remoteHosts=[],
            files=[{'name': 'config.json', 'sha256': config}]), fault)
    if fault == 'missing' or label in ('windows', 'in-place'):
        return
    content = b'inert payload'
    manifest = dict(schema=1, version='0.9.83', sessionProtocol=1,
                    platform='macos-arm64' if label.startswith('mac') else 'linux-x86_64',
                    files=[{'path': 'placeholder', 'sha256': digest(content)}])
    raw = json.dumps(manifest).encode()
    release = state / 'releases' / digest(raw)
    put(release / 'release.json', raw)
    put(release / 'dist/placeholder', b'changed' if fault == 'mismatch' else content)
    put(state / 'releases/active.json', {'current': release.name, 'previous': None})
    if fault == 'interrupted':
        put(state / 'releases/copy-{}.json'.format(digest(raw)), raw)


def sqlite_wal(folder):
    with TemporaryDirectory(dir=folder.parent) as stage:
        file = Path(stage) / 'status.sqlite3'
        with closing(sqlite3.connect(file)) as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE notes(id TEXT PRIMARY KEY, note TEXT)')
            db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
            db.execute('INSERT INTO notes VALUES (?, ?)', (THREAD, 'committed via WAL'))
            db.commit()
            for suffix in ('', '-wal'):
                name = file.name + suffix
                put(folder / name, (Path(stage) / name).read_bytes())


def host(home, user):
    scope = digest(json.dumps(['fixture-account', user], separators=(',', ':')).encode())
    for kind in ('tasks', 'priorities', 'todos'):
        store = home / f'enhancer-{kind}-v1-{scope}'
        put(store / 'identity', identity(kind + user))
        op = identity(kind)
        if kind == 'tasks':
            put(store / f'{THREAD}.1.json', dict(operation=op, confirmedAt=121,
                record={'version': 1, 'inputVersion': 0, 'note': user}))
        elif kind == 'priorities':
            put(store / f'session.{THREAD}.1.json', dict(operation=op, version=1, value='high'))
        else:
            blob = b'preserve separately'
            put(store / f'blob-{digest(blob)}-note.bin', blob)
            put(store / f'{op}.1.json', {'phase': {'kind': 'draft'}, 'id': op})
    put(home / 'worktrees' / f'todo-{identity("todos")}-{THREAD}/checkout/unsaved.txt', 'local edits')
    put(home / 'auth.json', EXCLUDED)


def rpm(root, fault):
    system = root / 'var/lib/codex-enhancer'
    if fault != 'missing':
        put(system / 'original.asar', ORIGINAL if fault != 'mismatch' else b'changed')
    proof = dict(mode=420, uid=0, gid=0, mtimeNs='1000', attributes='')
    name = 'codex-desktop' if fault == 'foreign' else 'chatgpt'
    tx = identity('rpm')
    value = dict(schema=1, transactionId=tx, version=VERSION, package=f'{name}-{VERSION}-1.x86_64',
                 phase='installed', entry=ENTRY, original=dict(proof, sha256=digest(ORIGINAL)),
                 patched=dict(proof, sha256=digest(PATCHED)))
    if fault == 'interrupted':
        value['phase'] = 'removing'
        value['nextPatched'] = dict(proof, sha256=digest(b'next'))
    receipt(system / 'installation.json', value, fault)
    put(system / 'control/release.json', {'schema': 1})
    put(root / 'etc/systemd/user/codex-enhancer-upgrade-check.path', 'synthetic unit')
    return system


def isolated(state, kind, fault):
    mac = kind != 'preview'
    archive = 'Contents/Resources/app.asar' if mac else 'resources/app.asar'
    target = state / ('Codex Enhancer.app' if mac else 'test-app')
    put(target / archive, PATCHED)
    runtime = str(state.parent / 'dist/runtime/main.js')
    put((target / 'Contents/Resources' if mac else target) / LINK,
        dict(home=str(state.parent), runtime=runtime, patchVersion='0.5.0'))
    details = dict(codexVersion=VERSION, runtimeType='owl', chromiumVersion='unknown')
    backup = state / 'backups' / VERSION / 'app.asar'
    value = dict(schema=1, status='installed', patchVersion='0.5.0', installedAt='2026-12-14T00:00:00Z',
                 source=dict(details, path=str(state.parent / 'absent-source'), rpm=None),
                 app=dict(details, archive=archive, entry=ENTRY),
                 target={'kind': 'test-copy', 'path': str(target if fault != 'foreign' else state.parent)},
                 files={'archive': dict(path=archive, originalSha256=digest(ORIGINAL), patchedSha256=digest(PATCHED))},
                 loader=dict(sentinel='CODEX_ENHANCER_LOADER_V1', link=LINK, runtime=runtime))
    if kind == 'mac-bundle':
        value['mac'] = dict(originalCodeHash='a' * 40, patchedCodeHash='b' * 40)
        backup = state / 'backups' / ('mac-' + 'a' * 40 + '.app') / archive
    elif kind == 'mac-metadata':
        signature = Path(str(backup) + '.mac-signature')
        fingerprints = []
        for name in ('Info.plist', 'MacOS/Example', '_CodeSignature/CodeResources'):
            file = signature / 'Contents' / name
            fingerprints.append(f'{put(file, "placeholder " + name)}:{file.stat().st_mode & 0o7777}')
        put(signature / 'receipt.json', dict(executable='Example', fingerprints=fingerprints))
    if fault != 'missing':
        put(backup, ORIGINAL if fault != 'mismatch' else b'changed')
    value['backup'] = dict(archive=str(backup))
    receipt(state / 'install.json', value, fault)
    if fault == 'interrupted' and mac:
        put(state / '.mac-copy/pending.json', value)
        put(state / '.mac-copy/previous.app' / archive, ORIGINAL)
    put(state / 'user-data/Local State', EXCLUDED)


def generate(destination, fault='normal'):
    if fault not in FAULTS:
        raise ValueError(fault)
    root = Path(destination).absolute()
    root.mkdir(mode=0o700)
    paths = {'system': rpm(root, fault)}
    for user in ('alice', 'bob'):
        home = root / 'home' / user
        paths[user] = home / '.local/state/codex-enhancer/in-place'
        board(paths[user], user, 'in-place', fault)
        host(home / '.codex', user)
    alice = root / 'home/alice'
    paths['preview'] = alice / '.local/share/codex-enhancer/preview-rpm/state'
    paths['unpacked'] = alice / 'Downloads/extracted/state'
    paths['windows'] = root / 'Users/win/Downloads/build/state'
    for kind in ('mac-bundle', 'mac-metadata'):
        paths[kind] = root / 'Users/mac/Downloads' / kind / 'state'
    for label, owner in [('preview', 'alice'), ('unpacked', 'alice'), ('windows', 'win'),
                         ('mac-bundle', 'mac'), ('mac-metadata', 'mac')]:
        board(paths[label], owner, label, fault)
    for label in ('preview', 'mac-bundle', 'mac-metadata'):
        isolated(paths[label], label, fault)
    secret = paths['preview'] / 'codex-home/auth.json'
    secret.parent.mkdir()
    if os.name == 'posix':
        secret.symlink_to(alice / '.codex/auth.json')
    else:
        put(secret, EXCLUDED)
    sqlite_wal(paths['unpacked'] / 'session-board')
    if fault != 'missing':
        put(paths['windows'] / 'official/launch.ps1', '# synthetic only')
    win = dict(pid=999999, appDir='X:/Synthetic', binary='X:/Synthetic/app/ChatGPT.exe',
               dataDir='X:/Users/win/AppData/Roaming/Codex/web/chatgpt-desktop',
               startedAt='2026-12-14T00:00:00Z', created='1')
    receipt(paths['windows'] / 'official/launch.json', win, fault)
    put(root / 'Users/win/Desktop/Codex 看板.lnk', b'inert shortcut placeholder')
    put(root / 'Users/win/Desktop/custom.lnk', b'preserve custom')
    put(root / 'Users/mac/Library/Keychains/example.keychain-db', EXCLUDED)
    put(root / 'occupied/session-board/records.json', {'user': 'retain target'})
    return paths


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--fault', choices=FAULTS, default='normal')
    args = parser.parse_args()
    print(json.dumps(generate(args.destination, args.fault), default=str, indent=2))
