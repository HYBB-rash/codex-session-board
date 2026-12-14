"""Immutable, detached snapshots. No activation or application import code."""
from contextlib import closing
import ctypes
import hashlib
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
from tempfile import gettempdir, TemporaryDirectory
import uuid

from files import canonical, digest, directory, document, encode, fingerprint, opened, plain, present, require, Refused
from inventory import classify, inventory, member, source_path
from ownership import is_current
from receipts import HASH


def sync_dir(folder):
    if os.name == 'posix':
        fd = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def move_exclusive(before, after):
    if os.name == 'nt':
        os.rename(before, after)
        return
    lib = ctypes.CDLL(None, use_errno=True)
    paths = os.fsencode(before), os.fsencode(after)
    if sys.platform == 'linux' and hasattr(lib, 'renameat2'):
        result = lib.renameat2(-100, paths[0], -100, paths[1], 1)
    elif sys.platform == 'darwin' and hasattr(lib, 'renamex_np'):
        result = lib.renamex_np(*paths, 4)
    else:
        raise Refused('exclusive-rename-unavailable')
    if result != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def guarded_output(path, protected):
    target = canonical(path)
    require(os.name != 'nt' or sys.version_info >= (3, 13), 'windows-private-output-requires-python-3.13')
    parent = directory(target.parent, private=os.name == 'nt')
    if os.name == 'posix':
        require(not parent.st_mode & 0o022, 'shared-output-parent')
    for root in protected:
        require(not target.is_relative_to(root) and not root.is_relative_to(target), 'overlapping-roots')
    require(not any(p.lower().endswith('.app') or p.lower() in ('.codex', 'windowsapps', 'codex-home',
            'session-board', 'releases', 'state', 'keychains', 'codex', 'chatgpt', 'codex-session-board',
            'user-data', 'xdg-config', 'in-place', 'window-v2') for p in target.parts), 'reserved-output-path')
    return target


def write_new(path, chunks):
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_BINARY', 0), 0o600), 'wb') as out:
        for chunk in chunks:
            out.write(chunk)
        out.flush()
        os.fsync(out.fileno())


def copy_checked(path, output, expected):
    with opened(path) as stream:
        checksum = hashlib.sha256()
        while chunk := stream.read(1024**2):
            checksum.update(chunk)
        require(checksum.hexdigest() == expected, 'source-changed-before-copy')
        stream.seek(0)
        write_new(output, iter(lambda: stream.read(1024**2), b''))
    require(fingerprint(output) == expected, 'changed-or-corrupt-member')


def sqlite_scratch_parent():
    parent = canonical(gettempdir())
    if sys.platform == 'darwin' and parent.is_relative_to('/var/folders'):
        parent = Path('/private/var/folders') / parent.relative_to('/var/folders')
        directory(parent, private=True)
    else:
        directory(parent, owned=False)
    return parent


def database_checks(root, members):
    summary = []
    for item in members:
        if not item['name'].endswith('status.sqlite3'):
            continue
        with TemporaryDirectory(dir=sqlite_scratch_parent()) as temp:
            directory(Path(temp), private=True)
            for candidate in members:
                if candidate['name'] in (item['name'], item['name'] + '-wal', item['name'] + '-journal'):
                    path = root / candidate['name']
                    copy_checked(path, Path(temp) / path.name, candidate['sha256'])
            with closing(sqlite3.connect(Path(temp) / 'status.sqlite3')) as db:
                db.execute('PRAGMA trusted_schema=OFF')
                db.execute('PRAGMA query_only=ON')
                require(db.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'sqlite-check-failed')
                tables = sorted(row[1] for row in db.execute('PRAGMA table_list')
                                if row[0] == 'main' and row[2] == 'table' and not row[1].startswith('sqlite_'))
                counts = []
                for table in tables:
                    quoted = '"' + table.replace('"', '""') + '"'
                    count = db.execute('SELECT count(*) FROM ' + quoted).fetchone()[0]
                    counts.append([digest(encode(table)), count])
                summary.append(dict(name=item['name'], counts=counts))
    return summary


def check_tree(root, expected):
    folders = {'.'}
    for name in expected:
        folders.update(path.as_posix() for path in Path(name).parents)
    actual = set()
    for name in folders:
        path = root / name
        directory(path, private=True)
        for child in path.iterdir():
            relative = child.relative_to(root).as_posix()
            if relative in folders:
                continue
            require(relative in expected and stat.S_ISREG(plain(child).st_mode), 'unlisted-member')
            require(is_current(child, plain(child), private=True), 'private-file-required')
            actual.add(relative)
    require(actual == expected, 'missing-member')


def verify(root, pin, kind='backup'):
    root = canonical(root)
    directory(root, private=True)
    file = root / 'manifest.json'
    require(re.fullmatch(HASH, pin) and fingerprint(file) == pin, 'manifest-digest')
    record = document(file)
    require(digest(encode(record)) == pin and record['format'] == 1 and record['kind'] == kind, 'snapshot-format')
    report = record['inventory']
    items = report['members']
    require(report['cutover'] is False and report['schema'] == 1 and items, 'unsupported-inventory')
    names = {item['name'] for item in items}
    require(len(names) == len(items) and all(classify(name) for name in names), 'unsafe-members')
    payload = root / 'isolated'
    check_tree(root, {'manifest.json', *('isolated/' + name for name in names)})
    for item in items:
        require(member(payload / item['name'], item['name']) == item, 'member-verification')
    require(record['databases'] == database_checks(payload, items), 'database-verification')
    return record


def check_windows_length(folder, members):
    def units(path):
        return len(str(path).encode('utf-16-le')) // 2

    for item in members:
        output = folder / 'isolated' / item['name']
        require(units(output) < 260 and units(output.parent) < 248, 'shorter-private-output-required')


def publish(target, report, kind, source, recheck, backup_pin=None):
    if present(target):
        file = target / 'manifest.json'
        require(present(file), 'occupied-target')
        pin = fingerprint(file)
        prior = verify(target, pin, kind)
        require(prior['inventory'] == report and prior['fromBackup'] == backup_pin, 'different-existing-snapshot')
        recheck()
        return pin
    suffix = uuid.uuid4().hex[:16] if os.name == 'nt' else str(uuid.uuid4())
    staging = target.parent / ('.enhancer-recovery-' + suffix)
    if os.name == 'nt':
        for folder in (staging, target):
            check_windows_length(folder, report['members'])
    staging.mkdir(mode=0o700)
    directory(staging, private=True)
    payload = staging / 'isolated'
    payload.mkdir(mode=0o700)
    for item in report['members']:
        path = payload / item['name']
        for folder in reversed(path.parents):
            if folder.is_relative_to(payload):
                if not present(folder):
                    folder.mkdir(mode=0o700)
                directory(folder, private=True)
        copy_checked(source(item['name']), path, item['sha256'])
    record = dict(format=1, kind=kind, inventory=report, fromBackup=backup_pin,
                  databases=database_checks(payload, report['members']))
    raw = encode(record)
    pin = digest(raw)
    write_new(staging / 'manifest.json', [raw])
    verify(staging, pin, kind)
    for folder, _, _ in os.walk(staging, topdown=False):
        sync_dir(folder)
    recheck()
    move_exclusive(staging, target)
    sync_dir(target.parent)
    return pin


def backup(state, output, host=None):
    report = inventory(state, host)
    state = Path(report['root'])
    host = canonical(host) if host is not None else None
    roots = [state.parent if state.name == 'state' else state]
    if host:
        roots.append(host)
    target = guarded_output(output, roots)

    def stable():
        require(inventory(state, host) == report, 'source-changed')

    return publish(target, report, 'backup', lambda name: source_path(state, host, name), stable)


def restore(vault, output, pin):
    vault = canonical(vault)
    record = verify(vault, pin)
    target = guarded_output(output, [vault, Path(record['inventory']['root'])])
    return publish(target, record['inventory'], 'restore', lambda name: vault / 'isolated' / name,
                   lambda: verify(vault, pin), pin)
