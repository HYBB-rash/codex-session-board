import collections
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid


def readonly(root, name):
    path = root / (name + '.sqlite')
    immutable = '' if Path(str(path) + '-wal').exists() else '&immutable=1'
    db = sqlite3.connect(path.as_uri() + '?mode=ro' + immutable, uri=True)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA query_only=1')
    db.execute('BEGIN')
    return db


def resolve(source, db, keys):
    ids = []
    for key in keys:
        assert re.fullmatch('[a-f0-9-]{13,36}', key)
        row, = db.execute('SELECT * FROM threads WHERE id LIKE ?', (key + '%',))
        tid = row['id']
        assert str(uuid.UUID(tid)) == tid and tid not in ids
        assert not row['archived'] and row['source'] == 'exec' and not row['attached_thread_parent_id']
        path = Path(row['rollout_path'] + '.zst')
        assert (source / 'sessions') in path.resolve().parents
        assert path.name.endswith(tid + '.jsonl.zst') and path.is_file()
        ids.append(tid)
    assert ids
    return ids


def subset(source, home, name, database, ids, tables):
    target = sqlite3.connect(home / (name + '.sqlite'))
    for sql, in database.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type!='table'"):
        target.execute(sql)
    for table in ['_sqlx_migrations', *tables]:
        if table in ('_sqlx_migrations', 'backfill_state'):
            rows = database.execute('SELECT * FROM ' + table)
        else:
            field = 'id' if table == 'threads' else 'thread_id'
            placeholders = ','.join('?' for _ in ids)
            rows = database.execute(f'SELECT * FROM {table} WHERE {field} IN ({placeholders})', ids)
        for row in rows:
            values = dict(row)
            if table == 'threads':
                original = Path(row['rollout_path'])
                copy = home / original.relative_to(source)
                assert home in copy.resolve().parents
                copy.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                shutil.copy2(str(original) + '.zst', str(copy) + '.zst')
                values['rollout_path'] = str(copy)
            target.execute(f'INSERT INTO {table} VALUES (' + ','.join('?' for _ in row) + ')', tuple(values.values()))
    target.commit()
    target.close()


def effects(home, ids):
    db = readonly(home, 'state_5')
    values = []
    for tid in ids:
        r, = db.execute('SELECT * FROM threads WHERE id=?', (tid,))
        receipt = [tuple(row) for row in db.execute('SELECT * FROM thread_read_receipts WHERE thread_id=?', (tid,))]
        path = Path(r['rollout_path'])
        if path.suffix != '.zst':
            path = Path(str(path) + '.zst')
        assert home in path.resolve().parents
        values.append(dict(read=receipt, updated=(r['updated_at'], r['updated_at_ms']), recent=(r['recency_at'], r['recency_at_ms']),
                           raw=hashlib.sha256(path.read_bytes()).digest(), mtime=path.stat().st_mtime_ns,
                           archived=r['archived'], tokens=r['tokens_used']))
    db.close()
    return values


class Server:
    def __init__(self, binary, home, experimental):
        self.home = home
        self.process = None
        self.methods = collections.Counter()
        self.notices = collections.Counter()
        self.experimental = experimental
        self.binary = str(binary)
        self.millis = []
        self.errors = collections.Counter()

    def start(self):
        work = str(self.home)
        policy = f'(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "{work}") (literal "/dev/null"))'
        env = dict(HOME=work, CODEX_HOME=work, TMPDIR=work, PATH='/usr/bin:/bin:/usr/sbin:/sbin', RUST_LOG='error')
        self.process = subprocess.Popen(['sandbox-exec', '-p', policy, self.binary, 'app-server', '--listen', 'stdio://'],
                                        cwd=work, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, text=True)
        r = self.rpc('initialize', dict(clientInfo=dict(name='history_acceptance', version='1'), capabilities=dict(experimentalApi=self.experimental)))
        self.send(dict(method='initialized'))
        return r['userAgent'].split(' ')[0].split('/')[-1]

    def send(self, message):
        self.process.stdin.write(json.dumps(message) + '\n')
        self.process.stdin.flush()

    def rpc(self, method, params):
        self.methods[method] += 1
        start = time.monotonic()
        self.send(dict(id=1, method=method, params=params))
        while True:
            line = self.process.stdout.readline()
            if not line:
                raise RuntimeError('app-server closed during ' + method)
            msg = json.loads(line)
            if 'method' in msg:
                self.notices[msg['method']] += 1
                assert 'id' not in msg
                continue
            assert msg['id'] == 1
            if 'error' in msg:
                error = msg['error']
                self.errors[error['code']] += 1
                disabled = 'thread/realtime/list requires experimentalApi capability'
                if error['code'] == -32600 and error.get('message') == disabled:
                    raise ValueError(error['code'], disabled)
                raise ValueError(error['code'])
            if method == 'thread/realtime/list':
                self.millis.append(round((time.monotonic() - start) * 1000, 2))
            return msg['result']

    def stop(self):
        if self.process:
            self.process.stdin.close()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()


def catalog(server):
    return server.rpc('thread/list', dict(limit=100, archived=False, sortKey='updated_at', sourceKinds=['exec'], useStateDbOnly=True, modelProviders=[]))['data']


def overview(server, ids):
    rows = catalog(server)
    assert set(ids) == {t['id'] for t in rows}
    fields = collections.Counter()
    for t in rows:
        detail = server.rpc('thread/read', dict(threadId=t['id'], includeTurns=False))['thread']
        turns = server.rpc('thread/turns/list', dict(threadId=t['id'], limit=1, itemsView='summary',sortDirection='desc'))
        fields[str((t.get('historyMode'),detail.get('historyMode'),t['sessionId']==t['id'],t['status']['type'],detail['status']['type'],
                    bool(t['preview']),bool(detail['preview']),t['preview']==detail['preview'], t['path']==detail['path'],t['updatedAt']==detail['updatedAt'],
                    len(turns['data']), turns.get('nextCursor') is None, turns.get('backwardsCursor') is None))] += 1
    return fields


class Lab:
    def __init__(self, server, ids, before):
        self.server = server
        self.ids = ids
        self.before = before
        self.by_id = {str(uuid.UUID(int=n, version=4)): tid for n, tid in enumerate(ids, 1)}
        self.mask = {tid: alias for alias,tid in self.by_id.items()}
        self.cursors = {}
        self.first = None

    def alias(self, value):
        if value is None:
            return None
        return self.mask.setdefault(value, 'alias-' + str(len(self.mask)))

    def thread(self, t):
        assert t['id'] in self.ids and t['source'] == 'exec' and not t['turns']
        assert self.server.home in Path(t['path']).resolve().parents
        fields = ('status','source','ephemeral','updatedAt','createdAt','recencyAt','historyMode')
        result = {key:t.get(key) for key in fields}
        for key in ('id','path','sessionId','forkedFromId','attachedToThreadId','parentThreadId','projectId','cwd'):
            result[key] = self.alias(t.get(key))
        result.update(preview=self.alias(t['preview']) if t['preview'] else '', name=self.alias(t.get('name')),section=None,sectionEnteredAt=None,turns=[])
        return result

    def turn(self, t):
        fields = ('status','startedAt','completedAt','itemsView')
        result = {key:t.get(key) for key in fields}
        result['id'] = self.alias(t['id'])
        result['items'] = [dict(type=item['type'],id=self.alias(item.get('id'))) for item in t['items']]
        return result

    def timeline(self, entry):
        return dict(type=entry['type'], turnId=self.alias(entry.get('turnId')), position=entry['position'],
                    status=entry.get('status'),item=dict(type=(entry.get('item') or {}).get('type')))

    def request(self, method, params):
        if method == 'report':
            return self.report()
        if method == 'restart':
            self.server.stop()
            return self.server.start()
        if 'threadId' in params:
            params['threadId'] = self.by_id[params['threadId']]
        if 'includedThreadIds' in params:
            params['includedThreadIds'] = [self.by_id[i] for i in params['includedThreadIds']]
        if params.get('cursor'):
            params['cursor'] = self.cursors[params['cursor']]
        if method in ('thread/archive', 'thread/unarchive'):
            assert set(params.keys()) == {'threadId'}
            self.server.rpc(method,params)
            return {}
        if method == 'thread/read':
            assert not params['includeTurns']
            return dict(thread=self.thread(self.server.rpc(method,params)['thread']))
        if method == 'thread/realtime/list':
            assert params['limit'] == 1
            resp = self.server.rpc(method,params)
            return dict(data=[{} for _ in resp['data']], nextCursor=self.alias(resp['nextCursor']),
                        coverage=resp['coverage'], snapshotEnd=resp['snapshotEnd'], projectedThroughItemIndex=resp['projectedThroughItemIndex'])
        mask = {'thread/list': self.thread, 'thread/loaded/list': self.alias,'thread/turns/list':self.turn,'thread/timeline/list':self.timeline}[method]
        result = self.server.rpc(method,params)
        cursor = result['nextCursor']
        if cursor:
            self.cursors[self.alias(cursor)] = cursor
        return dict(data=[mask(r) for r in result['data']],nextCursor=self.alias(cursor),backwardsCursor=self.alias(result.get('backwardsCursor')))

    def report(self):
        effects_now = effects(self.server.home,self.ids)
        changed = {k:sum(a[k]!=b[k] for a,b in zip(self.before,effects_now)) for k in self.before[0]}
        loaded = self.server.rpc('thread/loaded/list',dict(limit=100))['data']
        history = readonly(self.server.home,'thread_history_1')
        turns = [list(map(tuple, history.execute('SELECT turn_id,status,first_user_item_id FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal',(tid,)))) for tid in self.ids]
        history.close()
        if self.first is None:
            self.first = turns
        return dict(changed=changed,loaded=len(loaded),active=len(catalog(self.server)),calls=self.server.methods,
                    rejected=self.server.errors,
                    turnStarts=self.server.notices['turn/started'],matchedSinceProjection=self.first==turns,
                    counts=list(map(len,turns)), millis=self.server.millis)

    def serve(self):
        for line in sys.stdin:
            request = json.loads(line)
            try:
                result = self.request(request['method'], request['params'])
                response = dict(result=result)
            except ValueError as exc:
                if not isinstance(exc.args[0], int):
                    raise
                response = dict(error=exc.args[0])
                if len(exc.args) == 2:
                    response['message'] = exc.args[1]
            print(json.dumps(dict(id=request['id'],**response)), flush=True)


def main():
    if not __debug__:
        raise RuntimeError("assertions required")
    os.umask(0o077)
    options = json.loads(sys.stdin.readline())
    source = Path.home() / '.codex'
    binary = Path(options['binary']).expanduser().resolve(strict=True)
    assert binary.name == 'codex' and sys.platform == 'darwin'
    state = readonly(source, 'state_5')
    history = readonly(source, 'thread_history_1')
    ids = resolve(source, state, options['keys'])
    with tempfile.TemporaryDirectory(prefix='enhancer-history-') as temp:
        home = Path(temp).resolve()
        assert source not in home.parents and home not in source.parents and home != source
        subset(source, home, 'state_5', state, ids, ['threads','thread_read_receipts','backfill_state'])
        subset(source, home, 'thread_history_1', history, ids, ['thread_turns','thread_items','thread_history_projection_state','thread_realtime_items'])
        state.close()
        history.close()
        before = effects(home, ids)
        server = Server(binary, home, options.get('experimental', True))
        try:
            version = server.start()
            initial = overview(server, ids)
            assert before == effects(home, ids)
            print(json.dumps(dict(version=version, initial=initial)), flush=True)
            server.methods.clear()
            Lab(server,ids,before).serve()
        finally:
            server.stop()


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        import traceback
        print(type(exc).__name__,[(frame.name,frame.lineno) for frame in traceback.extract_tb(exc.__traceback__)],file=sys.stderr)
        sys.exit(1)
