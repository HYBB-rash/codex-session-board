import json
import sys
from pathlib import Path
from statistics import median

if not __debug__:
    raise SystemExit('Run without -O')
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'fixtures'


def data(name):
    return [json.loads(line) for line in (folder / (name + '.jsonl')).read_text().splitlines()]


def cost(case, start, end):
    series = [row for t, row in case['times'] if start <= t <= end]
    result = {key: sum(row[key] for row in series) for key in case['cost']}
    assert sum(result.values()) == 2 * result['total']
    return result


def report(case):
    first = case['stableAt']
    assert [t for t, _ in case['times']] == list(range(0, 321, 4))
    assert cost(case, 0, first) == case['initial']
    assert cost(case, first + 4, 320) == case['stable']
    assert cost(case, 0, 320) == case['cost']
    at80 = cost(case, 0, 80)
    native = sum(at80[k] for k in ('turns', 'detail', 'timeline'))
    return [first, case['initial']['total'], native, at80['total'], case['cost']['total']]


base, current = data('base'), data('current')
assert len(base) == len(current) == 9
for old, new in zip(base, current):
    key = ('kind', 'count', 'mixedHosts')
    assert all(old[k] == new[k] for k in key)
    kind, n = new['kind'], new['count']
    expected = 0 if kind == 'healthy' else n if kind == 'unprojected' else 2 * (n // 27)
    assert new['stages'][-1][1:] == [n - expected, expected, 0]
    assert all(failed <= expected for _, _, failed, _ in new['stages'])
    assert new['stable']['detail'] == new['stable']['repair'] == 0
    assert new['cost']['repair'] == (n - n // 27 if kind in ('raw', 'unprojected') else 0)
    if kind == 'unprojected':
        assert new['stable']['turns'] == new['stable']['timeline'] == 0
    if n:
        assert new['cost']['total'] < old['cost']['total']
        assert new['stable']['total'] < old['stable']['total']
    print(kind, n, report(old), report(new))

for name in ('base', 'current'):
    rows = data(name + '-latency')
    assert [row['count'] for row in rows] == [1, 27, 63]
    assert all(row['catalog'] == 12 and row['activeWait'] == 4 for row in rows)
    print(name, 'median ms', median(ms for row in rows for ms in row['eventMs']),
          'silent maxima', [row['silent']['max'] for row in rows])
