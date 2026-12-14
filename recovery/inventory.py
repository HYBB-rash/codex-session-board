"""Per-installation preservation inventory. Never import records into a running service."""
import re

from files import Refused, canonical, decode, digest, directory, document, encode, fingerprint, opened, plain, present, require
from ownership import current_owner
from receipts import HASH, UUID, board_root, inspect


RECORDS = {
    'board-offline.json': 'retired-offline-cache',
    'config.json': 'settings', 'ledger.json': 'ledger', 'records.json': 'records',
    'project-journal.json': 'projects', 'title-activation.json': 'historical-settings',
    'legacy-binding.json': 'account-binding', 'task-cache.json': 'cache',
    'cloud-records.json': 'cloud-management', 'cloud-writes.json': 'pending-writes',
}
SCOPED = {'cloud-workspaces', 'cloud-catalogues', 'history-sync'}
JOURNAL = rf'enhancer-(tasks|priorities)-v1-{HASH}'
DB = r'status\.sqlite3(?:-wal|-journal)?'
CREDENTIAL = re.compile(r'(?:password|secret|token|api[_-]?key|authorization|cookie|keychain|credential)', re.I)


def classify(name):
    parts = name.split('/')
    prefix, file = parts[0], parts[-1]
    if prefix == 'board':
        if len(parts) == 2 and file in RECORDS:
            return RECORDS[file]
        if len(parts) == 3 and parts[1] in SCOPED and re.fullmatch(HASH + r'\.json', file):
            return parts[1]
        if name.startswith('board/legacy-migration/snapshot/'):
            parts = parts[2:]
            if len(parts) == 2 and file in ('migration.json', 'config.json'):
                return 'legacy-snapshot'
        if len(parts) == 4 and parts[1] == 'remote-hosts' and re.fullmatch(HASH, parts[2]):
            if file in ('scan-progress.json', 'source.json'):
                return 'legacy-host'
        elif len(parts) != 2:
            return None
        if re.fullmatch(DB, file):
            return 'sqlite'
    if prefix == 'host' and len(parts) == 3 and (journal := re.fullmatch(JOURNAL, parts[1])):
        if file == 'identity':
            return 'store-id'
        if journal[1] == 'tasks':
            if re.fullmatch(UUID + r'\.\d+\.archive(?:\.settled)?', file):
                return 'archive-claim'
            if re.fullmatch(UUID + r'\.\d+\.json', file):
                return 'session-revisions'
        if journal[1] == 'priorities' and (file == 'migration-v1.json' or
                re.fullmatch(r'session\.' + UUID + r'\.\d+\.json', file)):
            return 'session-priorities'
    return None


def managed_directory(name):
    return name in ('board', 'host', 'board/legacy-migration', 'board/legacy-migration/snapshot') or (
        name.startswith('board/') and name[6:] in SCOPED or
        re.fullmatch(r'board/(?:legacy-migration/snapshot/)?remote-hosts(?:/' + HASH + ')?', name) or
        re.fullmatch('host/' + JOURNAL, name))


def no_credentials(data):
    if isinstance(data, dict):
        for key, value in data.items():
            require(not CREDENTIAL.search(key), 'credential-field-review-required')
            no_credentials(value)
    elif isinstance(data, list):
        for item in data:
            no_credentials(item)


def index_json(data, category):
    parsed = decode(data)
    no_credentials(parsed)
    if category == 'cloud-workspaces':
        require(isinstance(parsed, bool), 'invalid-workspace-setting')
        return {}
    require(isinstance(parsed, dict), 'invalid-record-object')
    keys = []
    pending = 0
    for scope, rows in parsed.items():
        if category in ('records', 'cloud-management') and isinstance(rows, dict):
            keys.extend(digest(encode([scope, key])) for key in rows)
        elif category == 'projects':
            require(isinstance(rows, dict) and isinstance(rows.get('intents', []), list), 'invalid-project-journal')
            keys.append(digest(encode(scope)))
            for intent in rows.get('intents', []):
                require(isinstance(intent, dict), 'invalid-project-intent')
                keys.append(digest(encode([scope, intent.get('id')])))
                pending += intent.get('done') is not True
        elif category == 'pending-writes':
            require(isinstance(rows, list), 'invalid-write-journal')
            pending += len(rows)
            for row in rows:
                require(isinstance(row, dict) and 'id' in row, 'invalid-pending-write')
                keys.append(digest(encode([scope, row['id']])))
        else:
            keys.append(digest(encode(scope)))
    result = {'keys': len(keys), 'keyDigest': digest(encode(sorted(keys)))}
    if pending:
        result['pending'] = pending
    return result


def member(path, name):
    category = classify(name)
    require(category, 'unmanaged-member')
    size = plain(path).st_size
    extra = {}
    if name.endswith('.json'):
        with opened(path) as stream:
            raw = stream.read()
        extra = index_json(raw, category)
        checksum = digest(raw)
    elif category in ('store-id', 'archive-claim'):
        with opened(path) as stream:
            raw = stream.read(64)
        require(size == len(raw) and (raw == b'settled' if name.endswith('.settled') else
                re.fullmatch(UUID.encode(), raw)), 'invalid-storage-identity-or-claim')
        checksum = digest(raw)
    else:
        checksum = fingerprint(path)
    return dict(name=name, category=category, bytes=size, sha256=checksum, **extra)


def retained(name):
    file = name.split('/')[-1]
    if CREDENTIAL.search(file) or file in ('auth.json', 'board-service.json', 'user-data', 'xdg-config'):
        return 'private-credentials-or-profile'
    if file.startswith(('enhancer-todos-', 'todo.')) or file in ('todo-cache.json', 'worktrees'):
        return 'separate-retirement-or-worktree-preservation'
    if file.endswith(('.lock.sqlite', '-shm', '.lock')) or file in ('official', 'releases', 'update-candidate'):
        return 'transient-or-runtime'
    if file in ('install.json', 'installation.json', 'backups', '.mac-copy', 'test-app', 'Codex Enhancer.app'):
        return 'retain-installation-evidence-in-place'
    return 'unknown-preserve-and-review'


def files_in(folder, prefix, keep):
    directory(folder)
    for item in sorted(folder.iterdir()):
        name = f'{prefix}/{item.name}'
        if classify(name):
            try:
                yield member(item, name)
            except Refused as error:
                if name != 'board/legacy-migration/snapshot/migration.json' or str(error) != 'invalid-json':
                    raise
                keep.append({'path': name, 'reason': 'damaged-receipt-retain-original'})
        elif managed_directory(name):
            yield from files_in(item, name, keep)
        elif prefix != 'host' or item.name.startswith('enhancer-') or item.name in ('worktrees', 'auth.json'):
            keep.append({'path': name, 'reason': retained(name)})


def snapshot_issues(board, members):
    by_name = {item['name']: item['sha256'] for item in members}
    issues = []
    for name in by_name:
        if name.endswith(('-wal', '-journal')) and name.rsplit('-', 1)[0] not in by_name:
            issues.append('orphan-database-journal')
    if present(board / 'legacy-migration'):
        base = 'board/legacy-migration/snapshot/'
        try:
            entry = document(board / 'legacy-migration/snapshot/migration.json')
            require(entry['version'] == 1 and entry['consistency'] == 'per_database', 'snapshot-schema')
            expected = {base + item['name']: item['sha256'] for item in entry['files']}
            actual = {k: v for k, v in by_name.items() if k.startswith(base) and k != base + 'migration.json'}
            require(base + 'config.json' in expected and len(expected) == len(entry['files']) and expected == actual,
                    'snapshot-members')
        except (Refused, KeyError, TypeError, FileNotFoundError):
            issues.append('review-legacy-snapshot')
    return issues


def source_path(state, host, name):
    require(classify(name), 'unmanaged-member')
    tag, path = name.split('/', 1)
    return (host if tag == 'host' else board_root(state)) / path


def journal_summary(members, issues):
    names = {item['name'] for item in members}
    ids = [item['sha256'] for item in members if item['category'] == 'store-id']
    stores = {n.rsplit('/', 1)[0] for n in names if n.startswith('host/')}
    if len(ids) != len(stores) or len(set(ids)) != len(ids):
        issues.append('review-missing-or-repeated-store-identity')
    if any(name.endswith('.archive.settled') and name[:-8] not in names for name in names):
        issues.append('orphan-archive-settlement')
    revisions = {}
    for name in names:
        match = re.fullmatch(r'(host/.*)\.(\d+)\.json', name)
        if match:
            revisions.setdefault(match[1], []).append(int(match[2]))
    for versions in revisions.values():
        if sorted(versions) != list(range(1, len(versions) + 1)):
            issues.append('review-revision-gap')
            break
    pending = {category: sum(item.get('pending', 0) for item in members if item['category'] == category)
               for category in ('pending-writes', 'projects')}
    pending['archive'] = sum(n.endswith('.archive') and n + '.settled' not in names for n in names)
    return pending


def inventory(state, host=None):
    state = canonical(state)
    if state.name == 'session-board':
        state = state.parent
    report = inspect(state)
    require(report['kind'] != 'fedora-system', 'inventory-each-user-in-place-state-separately')
    board = board_root(state)
    keep = [] if board == state else [{'path': p.name, 'reason': retained(p.name)}
                                      for p in sorted(state.iterdir()) if p != board]
    members = list(files_in(board, 'board', keep))
    if host is not None:
        host = canonical(host)
        info = directory(host)
        report['hostId'] = digest(encode([str(host), info.st_dev, info.st_ino, current_owner()]))
        members.extend(files_in(host, 'host', keep))
    require(members, 'no-managed-data')
    report['issues'].extend(snapshot_issues(board, members))
    report['pendingByType'] = journal_summary(members, report['issues'])
    pending = sum(report['pendingByType'].values())
    if pending:
        report['issues'].append('pending-writes-require-native-readback')
    if any(p['reason'] == 'unknown-preserve-and-review' for p in keep):
        report['issues'].append('review-excluded-files')
    report.update(schema=1, members=members, retained=keep, pending=pending)
    return report


def difference(source, destination):
    before, after = [{m['name']: m for m in report['members']} for report in (source, destination)]
    matches = source['sourceId'] == destination['sourceId'] and source.get('hostId') == destination.get('hostId')
    identity_keys = {k for mapping in (before, after) for k, row in mapping.items()
                     if row['category'] in ('store-id', 'account-binding')}
    changed = sorted(k for k in identity_keys if before.get(k) != after.get(k))
    return dict(identity='same-source' if matches and not changed else 'separate-installations',
                identityChanges=changed,
                sourceOnly=sorted(before.keys() - after.keys()), targetOnly=sorted(after.keys() - before.keys()),
                conflict=sorted(key for key in before.keys() & after.keys() if before[key] != after[key]),
                pending=[source['pending'], destination['pending']], cutover=False)
