import json
import sys
from pathlib import Path

if not __debug__:
    raise SystemExit('Run without -O')
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'native'


def load(name):
    return [json.loads(line) for line in (folder / (name + '.jsonl')).read_text().splitlines()]


def unchanged(row):
    assert row['active'] == 27 and row['loaded'] == row['turnStarts'] == 0
    assert not any(row['changed'].values()) and row['matchedSinceProjection']


original = load('mac-0.174.0-baseline')
assert original[1]['states'] == {} and len(original[1]['gaps']) == 27
assert original[1]['archive'] == 0 and original[2]['counts'] == [0] * 26 + [2]
for version in ['0.174.0', '0.177.3', 'app']:
    for mode in ['projected', 'disabled', 'decisions']:
        rows = load(f'mac-{version}-{mode}')
        assert rows[0]['initial'] == original[0]['initial']
        assert rows[0]['version'] == ('0.177.4' if version == 'app' else version)
        disabled = mode == 'disabled'
        for scan, effects in [(rows[1], rows[2]), (rows[3], rows[4])]:
            unchanged(effects)
            assert scan['archive'] == 27
            if disabled:
                assert scan['requests']['repair'] == 1 and effects['rejected']['-32600'] >= 1
                assert effects['counts'] == original[2]['counts'] and len(scan['gaps']) == 27
            else:
                assert scan['states'] == {'review': 22, 'blocked': 3} and scan['defer'] == 25
                assert sorted(r[0] for r in scan['gaps']) == [5, 27]
                assert sum(effects['counts'][:26]) == 41 and effects['counts'][26] == 2
                assert effects['calls']['thread/realtime/list'] == 26
        if not disabled:
            assert [rows[i]['requests']['repair'] for i in (1, 3)] == [26, 0]
        if mode == 'decisions':
            assert rows[5]['states'] == {'deferred': 25} and rows[6] == {'retained': 25}
            unchanged(rows[7])
        else:
            archived, restored = rows[5]['report'], rows[6]['restored']
            assert rows[5]['results'] == ['archived'] * 27 and archived['active'] == 0
            assert archived['changed']['archived'] == restored['active'] == 27
            assert restored['calls']['thread/unarchive'] == 27 and not restored['changed']['archived']
            assert restored['changed']['raw'] == archived['changed']['raw'] == 0
        print(version, mode, rows[1]['scanMs'], rows[3]['scanMs'], round(sum(rows[2]['millis']), 2))

sample, = load('rpm-history')
assert sample['requests']['repair'] == sample['turns'] == 1 and sample['state'] == 'review'
assert sample['readState'] and sample['unchanged'] and sample['archived'] and not sample['modelRequests']
archive = load('rpm-archive')
assert len({(r['active'], r['scheduled']) for r in archive}) == 4
for row in archive:
    assert row['archived'] and row['restored']
    if row['active'] or row['scheduled']:
        assert row['cancelChecked'] and row['noninteractiveRejected']
    else:
        assert row['undo'] and row['draftReopened']
for version in ('base', 'current'):
    trace = load('race-' + version)
    guards = [r for r in trace if r['op'] == 'guard'][:2]
    assert all(guards[0][k] == guards[1][k] for k in ('status', 'updatedAt', 'revision'))
    records = {r['stage']: r['records'] for r in trace if r['op'] == 'board'}
    assert bool(records['after-guard']) == (version == 'base')
    assert records['forced-target'][-1][-1] == 'interrupted'
    assert len(records['forced-target']) == (2 if version == 'base' else 1)
    print(version, records['after-guard'], records['forced-target'])
