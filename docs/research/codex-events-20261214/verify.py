"""Check the recorded counterexamples and recalculate latency from the projection log."""
from collections import Counter
import json
from pathlib import Path
import re
import statistics
import sys

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name('receipts')


def load(name):
    text = (ROOT / (name + '.jsonl')).read_text()
    assert not re.search(r'/home/|/tmp/|[a-f0-9]{8}-[a-f0-9]{4}-|Bearer |API_KEY|"promptText"', text)
    rows = [json.loads(line) for line in text.splitlines()]
    assert rows[-1]['op'] == 'end'
    assert not any(r.get('issues') or r.get('errors') or r['op'].endswith('-error') for r in rows)
    return rows


def find(rows, op, **fields):
    return [r for r in rows if r['op'] == op and all(r.get(k) == v for k, v in fields.items())]


def one(rows, op, **fields):
    result, = find(rows, op, **fields)
    return result


def wire():
    rows = load('wire')
    for mode in ['legacy', 'paginated']:
        thread = one(rows, 'created', mode=mode)['thread']
        held = find(rows, 'read', phase='held', thread=thread)
        assert [x['who'] for x in held] == ['A', 'B', 'S', 'A', 'O']
        assert [x['status'] for x in held] == ['inProgress', 'interrupted', 'interrupted', 'inProgress', 'inProgress']
        assert len({x['turn'] for x in held}) == 1
        assert not find(rows, 'event', thread=thread, who='O', method='turn/started')
        released = find(rows, 'read', phase='released', thread=thread)
        assert len(released) == 3 and all(r['status'] == 'completed' for r in released)
        if mode == 'paginated':
            assert held[1]['timeline']['entries'][-1][1] == 'item'
            assert released[1]['timeline']['entries'][-1][1] == 'turnCompleted'
        cards = find(rows, 'board', thread=thread)
        assert [c['state'] for c in cards] == ['in_progress', 'blocked', 'recovery', 'recovery']
        assert cards[1]['version'] == 2 and cards[1]['canArchive'] and cards[1]['canDefer']
    for kind in ['input', 'approval']:
        assert one(rows, 'pending-replay', mode=kind)['received']
        assert one(rows, 'read', who='S', phase=kind)['status'] == 'interrupted'
        assert not one(rows, 'board', phase=kind)['canArchive']
    keys = ['thread', 'turn', 'status', 'threadStatus', 'completedAt', 'timeline']
    assert all(one(rows, 'read', phase='dead')[k] == one(rows, 'read', phase='alive')[k] for k in keys)
    assert one(rows, 'read', phase='long', who='Z')['status'] == 'inProgress'
    assert one(rows, 'read', phase='long-finished')['status'] == 'completed'
    assert one(rows, 'read', phase='second-executor', who='A')['status'] == 'interrupted'
    assert one(rows, 'other-archive')['status'] == 'active writer'
    assert one(rows, 'nested-change')['seen'] == 0 and one(rows, 'direct-change')['seen'] > 0
    print('wire: double reads, waits, conflicting writes, process death, unload and handoff')


def desktop():
    rows = load('desktop')
    windows = find(rows, 'window')
    assert len(windows) == 2 and windows[0]['pid'] == windows[1]['pid'] != one(rows, 'init', who='daemon')['process']
    for w in [1, 2]:
        events = [r for r in find(rows, 'window-event', who=w) if r['phase'] not in ('disconnect', 'disposed')]
        counts = {kind: Counter(e['method'] for e in events if e['kind'] == kind)
                  for kind in ['notification', 'post:mcp-notification']}
        assert counts['notification']['item/completed'] > counts['post:mcp-notification']['item/completed']
        assert not counts['notification']['thread/reverted']
        assert one(rows, 'new-client', who=w)['same'] is False
        print('window', w, counts)
    rpc = one(rows, 'read', phase='proxy')
    app = one(rows, 'read', phase='tui-live')
    assert (app['thread'], app['turn']) == (rpc['thread'], rpc['turn'])
    assert rpc['status'] == 'inProgress' and app['turnStatus'] == 'interrupted'
    assert one(rows, 'desktop-board', phase='tui-live')['archive']
    assert one(rows, 'desktop-board', phase='tui-done')['state'] == 'recovery'
    assert one(rows, 'read', phase='after-revert')['turn'] == one(rows, 'read', phase='completed')['turn']


def coverage():
    rows = load('coverage')
    same = one(rows, 'same-second')
    assert same['same'] and not same['sameRevision'] and not same['localEvents']
    marks = [r['revision'] for r in find(rows, 'receipt')]
    assert marks[0] != marks[1] == marks[2] == marks[3]
    for executor in ['local', 'ssh']:
        assert one(rows, 'pair', phase='held', executor=executor)['records'][-1][1:] == ['blocked', True]
    counts = load('board')
    assert [r['reads'] for r in find(counts, 'stable')] == [24, 402, 264, 276, 408, 408]
    changes = find(counts, 'visible')
    assert [r['recovery'] for r in changes] == [0, 31, 4, 0]
    assert all(x['published'][-1]['recovery'] == x['recovery'] for x in changes[1:])
    print('coverage: read-state collisions, paired writers, stable scans, transient publications')


def daemon():
    rows = load('daemon')
    meta = one(rows, 'socket-probe')
    assert all(meta[k] for k in ['sameUid', 'executableMatches', 'sameHome',
                                 'peerMatchesDiagnostics', 'loadedListShape'])
    assert meta['limit'] == 1 and meta['serverVersion'] == one(rows, 'daemon-version')['version']
    for stage in ['seed', 'after-version', 'after-disconnect', 'new-thread-after-disconnect', 'new-owner-init']:
        sample = one(rows, 'provider', stage=stage)
        changed = stage in ('after-disconnect', 'new-thread-after-disconnect')
        assert sample['owner'] != changed and sample['observer'] == changed
    pid = one(rows, 'init', who='owner')['process']
    assert all((entry['process'] == pid) == (entry['who'] != 'independent') for entry in find(rows, 'init'))
    starts = find(rows, 'bootstrap')
    assert [r['loaded'] for r in starts] == [True, True, True, False]
    assert all(not r['events'] and not r['more'] for r in starts)
    reads = find(rows, 'read')
    assert len({(r['thread'], r['turn']) for r in reads}) == 1
    for stage in ['start', 'waiting', 'resumed']:
        via = one(rows, 'read', phase=stage, who='via-ssh')
        other = one(rows, 'read', phase=stage, who='independent')
        flags = ['waitingOnUserInput'] if stage == 'waiting' else []
        assert via['threadStatus'] == {'type': 'active', 'activeFlags': flags} and via['status'] == 'inProgress'
        assert other['threadStatus']['type'] == 'notLoaded' and other['status'] == 'interrupted'
    assert one(rows, 'read', phase='waiting', who='wait-join')['threadStatus']['activeFlags'] == ['waitingOnUserInput']
    assert one(rows, 'answer')['by'] == 'owner'
    assert all(r['status'] == 'completed' and r['loaded'] is False for r in find(rows, 'read', phase='unloaded'))
    assert one(rows, 'read', phase='unloaded', who='after-unload')['timeline']['entries'][-1][1] == 'turnCompleted'
    assert all(not r['requests'] and not r['details'] for r in find(rows, 'audit'))
    assert not one(rows, 'audit', who='independent')['statuses']
    statuses = one(rows, 'audit', who='via-ssh')['statuses']
    assert [r['type'] for r in statuses] == ['active', 'active', 'active', 'idle', 'notLoaded']
    assert statuses[1]['activeFlags'] == ['waitingOnUserInput']
    print('daemon: shared client metadata, SSH proxy vs independent server, no replay, waiting and unloading')


def compare(name):
    rows = load(name)
    epochs = find(rows, 'stimulus')
    assert len(epochs) == 7
    totals = Counter()
    for i, e in enumerate(epochs):
        end = epochs[i+1]['time'] if i+1 < len(epochs) else rows[-1]['ms']
        turn = one(rows, 'identity', label=e['label'])['turn']
        for result in find(rows, 'outcome', label=e['label']):
            strategy = result['strategy']
            matching = [r['time'] for r in find(rows, 'projection', strategy=strategy, id=e['id'],
                                               turn=turn, status=e['status']) if e['time'] <= r['time'] < end]
            if matching:
                assert abs(matching[0] - e['time'] - result['delay']) < .01
                totals[strategy] += 1
            else:
                assert result['delay'] is None
    print(name, 'matched', dict(totals))
    assert totals == {'board': 5, 'events': 4, 'hybrid': 6, 'linked': 2}
    for c in find(rows, 'cost'):
        assert sum(c['methods'].values()) == c['n']
        assert c['life'] == len(c['lifeMs']) == sum(c['methods'].get(k, 0) for k in
                                                   ['thread/read', 'thread/turns/list', 'thread/timeline/list'])
        print(c['name'], c['strategy'], c['n'], c['life'], c['lifeBytes'],
              statistics.median(c['lifeMs']) if c['lifeMs'] else '-')
    for key in totals:
        print(key, [r['delay'] for r in find(rows, 'outcome', strategy=key)])


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('assertions required')
    wire()
    desktop()
    coverage()
    daemon()
    compare('compare')
    compare('compare-ssh')
