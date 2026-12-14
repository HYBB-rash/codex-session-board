import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from files import Refused
from fixtures.layouts import generate, EXCLUDED
from inventory import classify, difference, inventory, source_path


class Inventory(unittest.TestCase):
    def setUp(self):
        space = TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.root = Path(space.name).resolve() / 'data'
        self.paths = generate(self.root)

    def test_seven_state_roots_and_retained_items(self):
        for key, state in self.paths.items():
            if key == 'system':
                continue
            with self.subTest(key=key):
                report = inventory(state)
                self.assertEqual(report['pending'], 1)
                self.assertIn('review-excluded-files', report['issues'])
                self.assertNotIn('review-legacy-snapshot', report['issues'])
                self.assertNotIn(EXCLUDED, str(report))
                names = {item['name'] for item in report['members']}
                self.assertNotIn('board/board-service.json', names)
                self.assertNotIn('board/ledger.json.lock.sqlite', names)
                self.assertIn('board/cloud-writes.json', names)
        names = {p['name'] for p in inventory(self.paths['unpacked'])['members']}
        self.assertIn('board/status.sqlite3-wal', names)

    def test_damaged_receipt_remains_in_place_while_data_can_be_rescued(self):
        paths = generate(self.root.parent / 'damaged', 'corrupt')
        report = inventory(paths['preview'] / 'session-board')
        self.assertIn('invalid-json', report['issues'])
        self.assertIn('review-legacy-snapshot', report['issues'])
        self.assertEqual(report['pending'], 1)
        self.assertIn('damaged-receipt-retain-original', {e['reason'] for e in report['retained']})

    def test_session_only_host_scope(self):
        host = self.root / 'home/alice/.codex'
        report = inventory(self.paths['alice'], host)
        files = [item for item in report['members'] if item['name'].startswith('host/')]
        self.assertEqual(len(files), 4)
        self.assertTrue(all('todos' not in item['name'] for item in files))
        self.assertIn('host/worktrees', {item['path'] for item in report['retained']})

    def test_same_account_different_installations(self):
        source = inventory(self.paths['alice'])
        for name in ('bob', 'preview'):
            target = inventory(self.paths[name])
            diff = difference(source, target)
            self.assertEqual(diff['identity'], 'separate-installations')
            self.assertIn('board/records.json', diff['conflict'])
            self.assertFalse(diff['cutover'])

    def test_refuses_secret_fields_and_unsafe_paths(self):
        state = self.paths['alice']
        for name in ('board/../auth.json', 'host/.codex/auth.json', '/board/config.json', 'board/a/../../status.sqlite3'):
            self.assertFalse(classify(name))
            with self.assertRaises(Refused):
                source_path(state, None, name)
        config = state / 'session-board/config.json'
        config.write_text(json.dumps({'fields': [{'accessToken': EXCLUDED}]}))
        with self.assertRaisesRegex(Refused, 'credential-field'):
            inventory(state)
        os.link(config, state / 'extra')
        with self.assertRaisesRegex(Refused, 'linked-file'):
            inventory(state)

    def test_orphan_pending_db_and_receipt_mismatch(self):
        state = self.paths['alice']
        (state / 'session-board/status.sqlite3-wal').write_bytes(b'partial')
        (state / 'session-board/legacy-migration/snapshot/config.json').write_text('{"changed":true}')
        report = inventory(state)
        self.assertIn('review-legacy-snapshot', report['issues'])
        self.assertIn('orphan-database-journal', report['issues'])

    def test_unresolved_intents_settled_archives_and_ledger_rotation(self):
        from fixtures.layouts import identity, put, THREAD
        host = self.root / 'home/alice/.codex'
        scope = next(host.glob('enhancer-tasks-*'))
        state = self.paths['alice']
        before = inventory(state, host)
        put(scope / f'{THREAD}.0.archive', identity('one'))
        put(scope / f'{THREAD}.0.archive.settled', 'settled')
        put(scope / f'{THREAD}.1.archive', identity('two'))
        put(scope / f'{THREAD}.3.json', {'operation': 'something'})
        (scope / 'identity').write_text(identity('different'))
        projects = {'scope': {'intents': [{'done': True, 'id': 'a'}, {'done': False, 'id': 'b'}]}}
        (state / 'session-board/project-journal.json').write_text(json.dumps(projects))
        report = inventory(state, host)
        self.assertEqual(report['pendingByType'], {'archive': 1, 'pending-writes': 1, 'projects': 1})
        self.assertIn('review-revision-gap', report['issues'])
        self.assertEqual(report['pending'], 3)
        diff = difference(before, report)
        self.assertEqual(diff['identity'], 'separate-installations')
        self.assertEqual(diff['identityChanges'], ['host/' + scope.name + '/identity'])

    def test_journal_metadata_cannot_carry_an_unrelated_secret(self):
        host = self.root / 'home/alice/.codex'
        store = next(host.glob('enhancer-priorities-*'))
        (store / 'identity').write_text(EXCLUDED)
        with self.assertRaisesRegex(Refused, 'invalid-storage'):
            inventory(self.paths['alice'], host)
