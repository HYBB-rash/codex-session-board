"""Offline self-check. No renderer, network, installed profile, or managed sessions."""
import json
import re
import subprocess
from pathlib import Path

if not __debug__:
    raise RuntimeError('run without -O')

lab = Path(__file__).resolve().parent
receipts = lab / 'receipts'


def load(name):
    return json.loads((receipts / (name + '.json')).read_bytes())


def lines(name):
    return [json.loads(line) for line in (receipts / (name + '.jsonl')).read_bytes().splitlines()]


def pair(data):
    return {row['sample']: row for row in data}


for file in receipts.iterdir():
    text = file.read_text()
    assert not re.search(r'(?i)\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b', text), file
    assert not re.search(r'"(content|parts|title|accountId|userId|email|token|cookie|mapping|url|body)"\s*:', text), file

for stage in ('quick', 'live', 'recheck', 'watch2', 'shape', 'last'):
    sample = load(stage)
    assert sample['build'] == load('renderer')['asar']
    assert sample['valid'] == (stage != 'live')
    assert sample['manifest'] == load('quick')['manifest']
    assert set(pair(sample['before'])) == {'C', 'W'}
    if sample['durationMs'] > 10000:
        assert sample['listenerDetached']

for alias, count, available, exchange in [('C', 19, 17, 19), ('W', 10, 10, 8)]:
    rows = pair(load('quick')['before'])[alias]['turns']
    assert len(rows) == count and sum(t['time'] for t in rows) == available
    assert sum(t['exchange'] for t in rows) == exchange
    assert all(t['working'] and t['native'] == t['maskedNative'] == ['success', True] for t in rows)
    assert all(not t['maskedLoaded'][1] and t['excluded'] is None for t in rows)
    assert sum(t['loaded'][1] for t in rows) == available
    assert all(t['time'] for t in pair(load('recheck')['before'])[alias]['turns'])
    assert not pair(load('last')['before'])[alias]['shape']['directAck']

first, second = load('live')['changes']
a, b = [pair(row['row'])['C'] for row in (first, second)]
assert a['refs'] == b['refs'] and not a['hasTime'] and b['hasTime']
assert load('watch2')['catalogStable'] and load('watch2')['accessStable']
assert len(load('watch2')['changes']) == 1
assert len(load('renderer')['composer']['examples']) == 9
native = load('native')
assert len(native['trace']) == 62 and len(native['matrix']) == 176
assert native['http'] == native['ws'] == 0
for stage in ('continuous', 'score'):
    output = subprocess.check_output(['node', str(lab / (stage + '.mjs'))])
    assert json.loads(output) == load(stage)

for ref, data in load('continuous').items():
    trials = lines('events-' + ref)
    assert len(trials) == 29 and trials.pop() == data['net']
    assert data['net']['conv'] == data['net']['ws'] == 0
    for trial in trials:
        times = [event['ms'] for event in trial['trace']]
        assert times == sorted(times)
    for src in ('chat', 'work'):
        assert len({t['mode'] for t in trials if t['source'] == src}) == 14
        for stats in data[src].values():
            assert stats['hits'] + len(stats['missed']) == 7

for src in ('chat', 'work'):
    edges = {(x['mode'], x['round']): x for x in lines('edges-539e7e66') if x['source'] == src}
    assert len(edges) == 14
    for mode in ('two', 'retry', 'regenerate'):
        echo = edges[mode, 1]['echo']
        assert echo['own'] and echo['active'] and not echo['old']['sameAttempt']
        assert not echo['old']['sameStream'] and echo['old']['samePrompt'] == (mode != 'two')
    for mode in ('sameId', 'singleChild', 'siblings'):
        row = edges[mode, 0]
        assert row['facts']['children'] == (3 if mode == 'siblings' else 1)
        assert (row['board'][-1][0] == 'review') == (mode != 'siblings')
    for mode in ('noFlag', 'noStop', 'noProperty'):
        row = edges[mode, 0]
        assert row['facts']['X'] == 'success' and not row['board'][-1][0]
    row = edges['clearedHandoff', 0]
    assert not row['facts']['verified'] and row['board'][-1][0] == 'review'
    summary = load('score')[src]
    assert len(summary['perVersion']) == 8
    assert all(v['checks'] == 88 and v['cloud'] == 0 for v in summary['perVersion'].values())
    search = summary['search']
    assert search['subsets'] == 512 and len(search['feasible']) == 1
    assert search['feasible'][0]['hits'] == 9 and all(summary['dropped'].values())
    assert summary['summary']['F']['undated']['wrong'] == ['opaque-handoff', 'opaque-after-recovery']
    raw = load('continuous')['539e7e66'][src]
    assert raw['A']['wrongEligibility'] == ['datedWait']
    assert raw['F']['hits'] == 7 and not raw['F']['falseEnd'] and not raw['F']['premature']
    for ref in ('5bc08591', 'd756ee69', '539e7e66'):
        order = load('order-' + ref)[src]
        assert len(order['records']) == 12
        assert order['override'] == ['newer-update-not-newer-execution']
        assert all(test['orderedErrors'] == 0 for test in order['rules'].values())
    log = load('log-539e7e66')['background'][src]
    assert log['invalidated'][-1]['invalid'] and log['cacheTimeConflict'][-1]['invalid']
    assert log['background'][0]['execution'] == 'review' and not log['afterStart'][0]['archive']
    assert log['summary'][1]['stored'] == 'review' and log['summary'][1]['execution'] is None

print('OK: paired observations, controlled renderer, 8 builds, ablations, background and manual ordering')
