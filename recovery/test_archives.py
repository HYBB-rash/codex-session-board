import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fixtures.layouts import generate, put, sqlite_wal
from receipts import discovered
from snapshots import backup, verify


class PreviousDataRoots(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.paths = generate(self.base / 'case')
        self.home = self.base / 'case/home/alice'

    def test_explicit_and_default_archives_are_distinct(self):
        parent = self.home / '.local/share/codex-enhancer'
        states = [parent / 'cloud-board-trial/state', parent / 'preview/state',
                  parent / 'preview.pre-official-rpm.1/state', parent / 'official/state/pre-official-rpm.2',
                  self.paths['preview'] / 'session-board.pre-official-rpm.3']
        for state in states:
            data = state if state.name != 'state' else state / 'session-board'
            put(data / 'board-offline.json', {'accountKey': 'fixture-account', 'cachedAt': 1, 'data': {}})
        legacy = parent.parent / 'codex-session-board'
        legacy.mkdir()
        sqlite_wal(legacy)
        report = discovered(self.home, [], self.paths['system'])
        roots = {item['root'] for item in report['candidates']}
        self.assertTrue(set(map(str, [legacy, *states])).issubset(roots))
        self.assertFalse(report['reviewRoots'])
        for index, state in enumerate([legacy, *states]):
            location = self.base / str(index)
            data = verify(location, backup(state, location))
            if state == legacy:
                self.assertEqual(data['databases'][0]['counts'][0][1], 1)
            else:
                self.assertEqual(data['inventory']['members'][0]['category'], 'retired-offline-cache')

    def test_xdg_belongs_only_to_the_selected_user(self):
        base = self.base / 'custom'
        state = base / 'codex-enhancer/in-place'
        state.mkdir(parents=True)
        with patch.dict(os.environ, {'XDG_STATE_HOME': str(base)}), patch('pathlib.Path.home', return_value=self.home):
            alice = discovered(self.home, [], self.paths['system'])
            bob = discovered(self.home.parent / 'bob', [], self.paths['system'])
        self.assertIn(str(state), {r['root'] for r in alice['candidates']})
        self.assertNotIn(str(state), {r['root'] for r in bob['candidates']})

    def test_untrusted_root_does_not_hide_healthy_roots(self):
        absent = self.home / 'unknown-state'
        report = discovered(self.home, [absent], self.paths['system'])
        self.assertEqual(report['reviewRoots'], [str(absent)])
        self.assertIn(str(self.paths['alice']), {r['root'] for r in report['candidates']})
