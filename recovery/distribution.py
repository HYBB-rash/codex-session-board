"""Build a detached recovery delivery or check it against a separately authenticated manifest digest."""
import argparse
import ast
import ctypes
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
from tempfile import mkdtemp
from zipfile import BadZipFile, ZIP_STORED, ZipFile


CONTENTS = ('kit.pyz', 'kit.pyz.sha256', 'distribution.py', 'README.md', 'README.zh.md')
MODULES = ('__main__.py', 'files.py', 'inventory.py', 'receipts.py', 'snapshots.py', 'isolation.py', 'ownership.py',
           'shortcut.py')
MAX_FILE = 2 * 1024 * 1024


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def plain(path):
    if os.name == 'nt':
        value = ctypes.windll.kernel32.GetFileAttributesW(ctypes.c_wchar_p(str(path)))
        require(value != -1 and not value & stat.FILE_ATTRIBUTE_REPARSE_POINT, 'reparse-or-unknown')
    info = path.lstat()
    require(not stat.S_ISLNK(info.st_mode), 'symlink')
    return info


def read(path):
    info = plain(path)
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= MAX_FILE, 'untrusted-file')
    flags = os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(path, flags), 'rb') as stream:
        require(os.path.samestat(info, os.fstat(stream.fileno())), 'replaced-file')
        result = stream.read(MAX_FILE + 1)
    require(len(result) == info.st_size and os.path.samestat(info, plain(path)), 'changed-file')
    return result


def module_record(data):
    with ZipFile(io.BytesIO(data)) as archive:
        require(archive.namelist() == list(MODULES), 'unexpected-module')
        require(all(item.compress_type == ZIP_STORED and item.file_size <= MAX_FILE
                    for item in archive.infolist()), 'invalid-archive')
        sources = {name: archive.read(name) for name in MODULES}
    allowed = {Path(name).stem for name in MODULES} | {
        'argparse', 'contextlib', 'ctypes', 'functools', 'hashlib', 'json', 'os', 'pathlib', 'platform',
        'plistlib', 're', 'sqlite3', 'stat', 'struct', 'subprocess', 'sys', 'tempfile', 'uuid',
    }
    versions = []
    for name, source in sources.items():
        tree = ast.parse(source, filename=name, feature_version=(3, 10))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                require(all(alias.name in allowed for alias in node.names), 'external-import')
            if isinstance(node, ast.ImportFrom):
                require(not node.level and node.module in allowed, 'external-import')
        if name == '__main__.py':
            versions = [ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign)
                        and any(isinstance(key, ast.Name) and key.id == 'VERSION' for key in node.targets)]
    require(len(versions) == 1 and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', versions[0]), 'version')
    return versions[0], {key: digest(source) for key, source in sources.items()}


def manifest(contents):
    kit_digest = digest(contents['kit.pyz'])
    require(contents['kit.pyz.sha256'] == f'{kit_digest}  kit.pyz\n'.encode(), 'checksum-sidecar')
    version, modules = module_record(contents['kit.pyz'])
    return dict(schema=1, name='codex-enhancer-recovery', version=version,
                snapshotFormat=1, cutover=False, publisherSignature=None,
                requirements={'linux-x86_64': 'Python >=3.10', 'macos-arm64': 'Python >=3.10',
                              'windows-x64': 'Python >=3.13, local fixed NTFS', 'sqlite': '>=3.37'},
                modules=modules, files={name: dict(bytes=len(raw), sha256=digest(raw)) for name, raw in contents.items()})


def encode(record):
    return (json.dumps(record, sort_keys=True, indent=2) + '\n').encode()


def verify(folder, pin):
    require(re.fullmatch('[a-f0-9]{64}', pin), 'expected-external-sha256')
    require('..' not in folder.parts, 'parent-traversal')
    root = folder.absolute()
    if os.name == 'nt':
        require(re.fullmatch('[A-Za-z]:', root.drive) and all(':' not in p and not p.endswith(('.', ' '))
                for p in root.parts[1:]), 'local-path-required')
    for part in (*reversed(root.parents), root):
        require(stat.S_ISDIR(plain(part).st_mode), 'invalid-root')
    file = root / 'manifest.json'
    raw = read(file)
    require(digest(raw) == pin, 'external-manifest-digest')
    require({path.name for path in root.iterdir()} == {*CONTENTS, file.name}, 'unexpected-delivery-contents')
    report = json.loads(raw)
    contents = {name: read(root / name) for name in CONTENTS}
    for name, data in contents.items():
        require(digest(data) == report['files'][name]['sha256'], 'artifact-digest')
    require(encode(manifest(contents)) == raw, 'inconsistent-manifest')
    return dict(version=report['version'], manifestSha256=pin, kitSha256=report['files']['kit.pyz']['sha256'],
                publisherAuthenticated=False, cutover=False)


def build(folder):
    base = Path(__file__).resolve().parent
    sys.path.insert(0, str(base))
    try:
        from build import build as zipapp
        from files import directory, present
        from snapshots import guarded_output, move_exclusive, sync_dir, write_new
    finally:
        sys.path.pop(0)
    target = guarded_output(folder, [base])
    require(not present(target), 'new-directory-required')
    stage = Path(mkdtemp(dir=target.parent, prefix='.recovery-delivery-'))
    directory(stage, private=True)
    zipapp(stage / 'kit.pyz')
    for name in ('distribution.py', 'README.md', 'README.zh.md'):
        data = read(base / name).replace(b'\r\n', b'\n')
        if name.endswith('.md'):
            data = re.sub(rb'\[([^\]]+)\]\((?!https?://|README(?:\.zh)?\.md\))[^)]+\)', rb'\1', data)
        write_new(stage / name, [data])
    raw = encode(manifest({name: read(stage / name) for name in CONTENTS}))
    write_new(stage / 'manifest.json', [raw])
    pin = digest(raw)
    verify(stage, pin)
    sync_dir(stage)
    move_exclusive(stage, target)
    sync_dir(target.parent)
    verify(target, pin)
    return pin


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='action', required=True)
    actions.add_parser('build').add_argument('new_directory', type=Path)
    check = actions.add_parser('verify')
    check.add_argument('directory', type=Path)
    check.add_argument('--sha256', required=True, help='SHA-256 of manifest.json from a separate trusted channel')
    args = parser.parse_args()
    try:
        if args.action == 'build':
            print(build(args.new_directory))
        else:
            print(json.dumps(verify(args.directory, args.sha256), sort_keys=True))
    except (OSError, ValueError, TypeError, KeyError, SyntaxError, BadZipFile, RecursionError) as error:
        print(f'delivery rejected ({type(error).__name__}): {error}', file=sys.stderr)
        sys.exit(1)
