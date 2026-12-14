"""Read evidence only. An installation receipt is never permission to mutate its targets."""
import os
from pathlib import Path, PurePosixPath
import re
from ownership import current_owner
from files import canonical, digest, directory, document, encode, fingerprint, plain, present, require, Refused


MAC = 'Codex Enhancer.app'
MAC_ARCHIVE = 'Contents/Resources/app.asar'
LINK = '.codex-enhancer-link.json'
HASH = r'[0-9a-f]{64}'
UUID = r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'


HISTORY = ('preview', 'preview-rpm', 'cloud-board-trial', 'official', 'official-mac')


def board_root(state):
    if state.name == 'codex-session-board' or ('pre-official-rpm.' in state.name and
            not present(state / 'session-board')):
        return state
    return state / 'session-board'


def xdg(home, name, default):
    yield home / default
    custom = os.environ.get(name)
    if home == Path.home() and custom and Path(custom).is_absolute():
        yield canonical(custom)


def discovered(home, extras, system):
    home = canonical(home)
    directory(home)
    roots = [canonical(system)]
    reviews = []
    parents = []
    shortcuts = [(home / 'Desktop', '.lnk'), (home / 'Applications', 'Codex 看板.app')]
    for folder in xdg(home, 'XDG_STATE_HOME', '.local/state'):
        parents.append(folder / 'codex-enhancer')
        roots.append(folder / 'codex-enhancer/in-place')
    for folder in xdg(home, 'XDG_DATA_HOME', '.local/share'):
        parents.append(folder / 'codex-enhancer')
        roots.append(folder / 'codex-session-board')
        shortcuts.append((folder / 'applications', '.desktop'))
    for parent in parents:
        roots.extend(parent / name / 'state' for name in HISTORY)
    explicit = list(map(canonical, extras))
    search = [*parents, *(r.parent for r in roots if r.name == 'state'),
              *(r for r in roots if r != canonical(system)), *explicit]
    for base in dict.fromkeys(search):
        try:
            if present(base):
                directory(base)
                for item in sorted(base.iterdir()):
                    if 'pre-official-rpm.' in item.name:
                        directory(item)
                        roots.append(item / 'state' if present(item / 'state') else item)
        except (OSError, Refused):
            reviews.append(str(base))
    entries = []
    for base, pattern in dict.fromkeys(shortcuts):
        try:
            if present(base):
                directory(base)
                entries.extend(str(p) for p in sorted(base.iterdir()) if p.name.lower().endswith(pattern.lower()))
        except (OSError, Refused):
            reviews.append(str(base))
    candidates = []
    for root in dict.fromkeys([*roots, *explicit]):
        try:
            if root in explicit or present(root):
                candidates.append(inspect(root))
        except (OSError, Refused):
            reviews.append(str(root))
    return {'candidates': candidates, 'preserveEntries': entries, 'reviewRoots': sorted(set(reviews)),
            'coverage': 'known-paths-plus-explicit-roots', 'cutover': False}


def verify_rpm(root):
    proof = document(root / 'installation.json', owned=False)
    version = proof['version']
    require(proof['schema'] == 1 and re.fullmatch(UUID, proof['transactionId']) and
            re.fullmatch(r'\d+\.\d+\.\d+', version) and proof['package'] == f'chatgpt-{version}-1.x86_64'
            and proof['entry'] == '.vite/build/early-bootstrap.js', 'rpm-identity')
    require(proof['phase'] in ('preparing', 'prepared', 'installed', 'removing'), 'rpm-phase')
    for key in ['original', 'patched', 'nextPatched']:
        if (key == 'nextPatched' and key not in proof) or (key == 'patched' and proof['phase'] == 'preparing'):
            continue
        item = proof[key]
        require(item['uid'] == item['gid'] == 0 and isinstance(item['mode'], int) and
                re.fullmatch(r'\d+', item['mtimeNs']) and isinstance(item['attributes'], str)
                and re.fullmatch(HASH, item['sha256']), 'rpm-proof')
    require(fingerprint(root / 'original.asar', owned=False) == proof['original']['sha256'], 'rpm-backup-digest')
    return proof['phase']


def verify_metadata(backup):
    base = Path(str(backup) + '.mac-signature')
    receipt = document(base / 'receipt.json')
    exe = receipt['executable']
    require(exe and exe not in ('.', '..') and Path(exe).name == exe, 'mac-executable')
    files = [base / 'Contents' / name for name in ('Info.plist', 'MacOS/' + exe, '_CodeSignature/CodeResources')]
    for folder, allowed in ((base, {'receipt.json', 'Contents'}),
                            (base / 'Contents', {'Info.plist', 'MacOS', '_CodeSignature'}),
                            (base / 'Contents/MacOS', {exe}),
                            (base / 'Contents/_CodeSignature', {'CodeResources'})):
        directory(folder)
        require({item.name for item in folder.iterdir()} == allowed, 'mixed-mac-signature-materials')
    require([f'{fingerprint(p)}:{plain(p).st_mode & 0o7777}' for p in files] == receipt['fingerprints'],
            'mac-metadata-digest')


def historical_location(active, retired):
    if present(retired):
        require(not present(active), 'two-mac-materials')
        return retired
    return active


def mac_storage(state):
    return state / ('.retired-' + fingerprint(state / 'install.json'))


def verify_copy(state):
    value = document(state / 'install.json')
    target = value['target']
    require(value['schema'] == 1 and value['status'] in ('installed', 'removed') and
            target['kind'] == 'test-copy', 'copy-receipt')
    mac = target['path'] == str(state / MAC)
    root = state / (MAC if mac else 'test-app')
    require(target['path'] == str(root) and value['source']['path'] != str(root), 'copy-identity')
    if mac:
        root = historical_location(root, mac_storage(state) / 'copy')
    archive = value['files']['archive']
    name = MAC_ARCHIVE if mac else 'resources/app.asar'
    require(value['app']['archive'] == name == archive['path'], 'copy-archive')
    expected = archive['originalSha256' if value['status'] == 'removed' else 'patchedSha256']
    require(fingerprint(root / name) == expected, 'copy-digest')
    if value['status'] == 'installed':
        link = document((root / 'Contents/Resources' if mac else root) / LINK)
        require(link['home'] == str(state.parent) and link['runtime'] == value['loader']['runtime']
                and link['patchVersion'] == value['patchVersion'] and value['loader']['link'] == LINK
                and value['loader']['sentinel'] == 'CODEX_ENHANCER_LOADER_V1', 'copy-loader')
    backup = Path(value['backup']['archive'])
    if 'mac' in value:
        code = value['mac']['originalCodeHash']
        require(mac and re.fullmatch(r'[0-9a-f]{40}', code) and
                re.fullmatch(r'[0-9a-f]{40}', value['mac']['patchedCodeHash']) and
                backup == state / 'backups' / f'mac-{code}.app' / name, 'mac-backup-identity')
        backup = historical_location(backup.parents[2], mac_storage(state) / 'original') / name
        kind = 'mac-bundle'
    else:
        version = value['app']['codexVersion']
        require(re.fullmatch(r'\d+(?:\.\d+)+', version) and
                backup.parent == state / 'backups' / version and
                backup.name in ('app.asar', archive['originalSha256'] + '.asar'), 'backup-path')
        if mac:
            backup = historical_location(backup.parent, mac_storage(state) / 'original') / backup.name
            verify_metadata(backup)
        kind = 'mac-metadata' if mac else 'fedora-preview'
    require(fingerprint(backup) == archive['originalSha256'], 'backup-digest')
    return kind, value


def verify_launcher(state):
    launch = document(state / 'official/launch.json')
    require(isinstance(launch['pid'], int) and launch['pid'] > 0 and all(
        isinstance(launch[k], str) and launch[k] for k in ('appDir', 'binary', 'dataDir', 'startedAt')
    ), 'launcher-receipt')
    if launch['binary'].lower().endswith('.exe'):
        require(present(state / 'official/launch.ps1'), 'missing-script')


def verify_release(store):
    pointer = document(store / 'active.json')
    for slot in ('current', 'previous'):
        key = pointer[slot]
        if slot == 'previous' and key is None:
            continue
        require(re.fullmatch(HASH, key), 'release-id')
        root = store / key
        file = root / 'release.json'
        require(fingerprint(file) == key, 'release-manifest-digest')
        manifest = document(file)
        require(manifest['schema'] == 1 and isinstance(manifest['files'], list) and manifest['files'], 'release-schema')
        names = set()
        for item in manifest['files']:
            name = item['path']
            parts = PurePosixPath(name).parts
            require(parts and not name.startswith('/') and '..' not in parts and not set(name) & set('\\:') and
                    name == '/'.join(parts) and name not in names, 'release-path')
            names.add(name)
            require(fingerprint(root / 'dist' / name) == item['sha256'], 'release-file-digest')
    return pointer['current']


def inspect(path):
    state = canonical(path)
    require(not any(p.casefold() == 'window-v2' for p in state.parts), 'active-window-state')
    system = state.parts[-3:] == ('var', 'lib', 'codex-enhancer')
    info = directory(state, owned=not system)
    kind = 'unpacked'
    issues = []
    details = {}
    if system:
        kind = 'fedora-system'
    elif state.parts[-2:] == ('codex-enhancer', 'in-place'):
        kind = 'fedora-user'
    elif state.name == 'codex-session-board':
        kind = 'legacy-board'
    elif present(state / 'install.json'):
        kind = 'copy'
    elif present(state / 'official/launch.ps1'):
        kind = 'windows-launcher'
    elif state.parts[-3:] == ('codex-enhancer', 'official', 'state'):
        kind = 'fedora-official'
    elif state.parent.name in HISTORY:
        kind = 'legacy-' + state.parent.name
    elif present(state / 'official'):
        kind = 'official-launcher'
    try:
        if system:
            details['phase'] = verify_rpm(state)
            issues.append('verify-package-and-original-with-administrator')
        elif kind == 'copy':
            details['receiptSha256'] = fingerprint(state / 'install.json')
            kind, receipt = verify_copy(state)
            details['status'] = receipt['status']
            if kind.startswith('mac'):
                issues.append('verify-native-signatures-on-mac')
                if present(mac_storage(state)):
                    issues.append('check-mac-isolation-journal')
        elif present(state / 'official/launch.json'):
            verify_launcher(state)
        elif present(state / MAC) or present(state / 'test-app'):
            issues.append('missing-copy-receipt')
    except (Refused, OSError, TypeError, KeyError) as error:
        issues.append(str(error) if isinstance(error, Refused) else 'missing-or-invalid-receipt-material')
    if not system:
        if any('pre-official-rpm.' in p for p in state.parts):
            issues.append('review-pre-rpm-identity')
        for name in ('.mac-copy', '.mac-copy-lock', 'official/board.json', 'session-board/board-service.json'):
            if present(state / name):
                issues.append('check:' + name)
        if present(state / 'releases'):
            try:
                details['release'] = verify_release(state / 'releases')
            except (Refused, OSError, TypeError, KeyError) as error:
                issues.append(str(error) if isinstance(error, Refused) else 'missing-or-invalid-release')
        if not present(board_root(state)):
            issues.append('missing-session-board')
    return {'root': str(state), 'kind': kind, 'issues': issues, 'cutover': False,
            'sourceId': digest(encode([str(state), info.st_dev, info.st_ino, info.st_uid if system else current_owner()])), **details}
