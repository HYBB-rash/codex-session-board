"""Offline, preservation-only Codex Enhancer recovery tool."""
import argparse
import json
from pathlib import Path
import sqlite3
import sys

from files import Refused, canonical, present, require
from inventory import inventory, difference
from isolation import isolate
from receipts import discovered, inspect
from snapshots import backup, restore, verify
from shortcut import shortcut


VERSION = '1.0.4'


def options():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', action='version', version=VERSION)
    actions = parser.add_subparsers(dest='action', required=True)
    discover = actions.add_parser('discover', help='Find roots and preserve user shortcut candidates')
    discover.add_argument('--home', type=Path, default=Path.home())
    discover.add_argument('--system', type=Path, default=Path('/var/lib/codex-enhancer'))
    discover.add_argument('--state', type=Path, action='append', default=[])
    actions.add_parser('inspect', help='Check historical installation evidence').add_argument('state', type=Path)
    entry = actions.add_parser('shortcut', help='Compare recorded local .lnk hints without Shell resolution')
    entry.add_argument('state', type=Path)
    entry.add_argument('link', type=Path)
    for name in ('inventory', 'backup'):
        source = actions.add_parser(name)
        source.add_argument('state', type=Path)
        source.add_argument('--host', type=Path, help='Explicit CODEX_HOME for scoped session records only')
        if name == 'backup':
            source.add_argument('destination', type=Path)
    for name in ('mac-plan', 'mac-isolate'):
        mac = actions.add_parser(name)
        mac.add_argument('state', type=Path)
        mac.add_argument('snapshot', type=Path)
        mac.add_argument('--sha256', required=True)
        mac.add_argument('--host', type=Path)
        if name == 'mac-isolate':
            mac.add_argument('--confirm', required=True)
            mac.add_argument('--writers-stopped', required=True, action='store_true')
    for name in ('verify', 'restore', 'diff'):
        source = actions.add_parser(name)
        source.add_argument('snapshot', type=Path)
        source.add_argument('--sha256', required=True, help='Digest returned by backup or restore')
        if name == 'verify':
            source.add_argument('--kind', choices=['backup', 'restore'], default='backup')
        else:
            source.add_argument('destination', type=Path)
        if name == 'diff':
            source.add_argument('--host', type=Path)
    return parser.parse_args()


def review_destination(report, destination, host):
    target = canonical(destination)
    if not present(target):
        return dict(destination='absent', sourceCount=len(report['members']), cutover=False)
    try:
        current = inventory(target, host)
    except (OSError, Refused):
        return dict(destination='occupied-unverified', conflict=True, cutover=False)
    return dict(destination='occupied', **difference(report, current))


def execute(args):
    minimum = (3, 13) if sys.platform == 'win32' else (3, 10)
    require(sys.version_info >= minimum, 'unsupported-python')
    require(sqlite3.sqlite_version_info >= (3, 37, 0), 'unsupported-sqlite')
    action = args.action
    if action == 'discover':
        return discovered(args.home, args.state, args.system)
    if action == 'shortcut':
        return shortcut(args.state, args.link)
    if action == 'inspect':
        return inspect(args.state)
    if action in ('mac-plan', 'mac-isolate'):
        return isolate(args.state, args.snapshot, args.sha256, args.host, getattr(args, 'confirm', None))
    if action == 'inventory':
        return inventory(args.state, args.host)
    if action == 'diff':
        report = verify(args.snapshot, args.sha256)['inventory']
        return review_destination(report, args.destination, args.host)
    if action == 'backup':
        sha = backup(args.state, args.destination, args.host)
        kind, path = 'backup', args.destination
    elif action == 'restore':
        sha = restore(args.snapshot, args.destination, args.sha256)
        kind, path = 'restore', args.destination
    else:
        sha, kind, path = args.sha256, args.kind, args.snapshot
    record = verify(path, sha, kind)
    report = record['inventory']
    items = report['members']
    return dict(kind=kind, sha256=sha, sourceId=report['sourceId'], issues=report['issues'],
                files=len(items), bytes=sum(m['bytes'] for m in items), pending=report['pending'],
                pendingByType=report['pendingByType'], retained=len(report['retained']), databases=record['databases'], cutover=False)


if __name__ == '__main__':
    args = options()
    try:
        data = execute(args)
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error, RecursionError) as error:
        detail = str(error) if isinstance(error, Refused) else type(error).__name__
        print(json.dumps(dict(error=detail, cutover=False)), file=sys.stderr)
        sys.exit(1)
    print(json.dumps(data, sort_keys=True, indent=2))
    if args.action == 'diff' and data['destination'] != 'absent':
        sys.exit(2)
