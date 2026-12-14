import os
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from files import Refused, digest, encode
from fixtures.layouts import generate, EXCLUDED
from snapshots import backup, copy_checked, restore, verify, move_exclusive, sqlite_scratch_parent
from inventory import inventory


class DetachedData(unittest.TestCase):
    def setUp(self):
        space = TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.root = Path(space.name).resolve()
        self.paths = generate(self.root / 'layouts')
        self.state = self.paths['unpacked']
        self.vault = self.root / 'vault'
        self.output = self.root / 'output'

    def test_real_wal_restore_and_repeat(self):
        host = self.root / 'layouts/home/alice/.codex'
        pin = backup(self.state, self.vault, host)
        before = verify(self.vault, pin)
        self.assertEqual(before['databases'][0]['counts'][0][1], 1)
        self.assertEqual(backup(self.state, self.vault, host), pin)
        result = restore(self.vault, self.output, pin)
        self.assertEqual(restore(self.vault, self.output, pin), result)
        after = verify(self.output, result, 'restore')
        self.assertEqual(before['inventory'], after['inventory'])
        self.assertEqual(before['databases'], after['databases'])
        for path in self.output.rglob('*'):
            if path.is_file():
                self.assertNotIn(EXCLUDED.encode(), path.read_bytes())

    @unittest.skipUnless(os.name == 'posix', 'POSIX temporary directory')
    def test_only_the_darwin_system_scratch_prefix_maps_to_the_private_tree(self):
        with patch('sys.platform', 'darwin'), patch('snapshots.gettempdir', return_value='/var/folders/aa/bb/T'), \
                patch('snapshots.directory') as check:
            self.assertEqual(sqlite_scratch_parent(), Path('/private/var/folders/aa/bb/T'))
            check.assert_called_once_with(Path('/private/var/folders/aa/bb/T'), private=True)
        link = self.root / 'redirected'
        link.symlink_to(self.root, target_is_directory=True)
        with patch('sys.platform', 'darwin'), patch('snapshots.gettempdir', return_value=str(link)), \
                self.assertRaisesRegex(Refused, 'link-or-reparse-point'):
            backup(self.state, self.vault)
        self.assertFalse(self.vault.exists())

    def test_wrong_pin_extra_or_tampered_members_refused(self):
        pin = backup(self.state, self.vault)
        with self.assertRaisesRegex(Refused, 'digest'):
            restore(self.vault, self.output, '0' * 64)
        (self.vault / 'unexpected').touch(mode=0o600)
        with self.assertRaisesRegex(Refused, 'unlisted'):
            verify(self.vault, pin)
        (self.vault / 'unexpected').unlink()
        (self.vault / 'isolated/board/records.json').write_text('{}')
        with self.assertRaisesRegex(Refused, 'member-verification'):
            restore(self.vault, self.output, pin)
        self.assertFalse(self.output.exists())

    def test_untrusted_manifest_path(self):
        backup(self.state, self.vault)
        path = self.vault / 'manifest.json'
        manifest = json.loads(path.read_bytes())
        manifest['inventory']['members'][0]['name'] = 'board/../auth.json'
        body = encode(manifest)
        path.write_bytes(body)
        with self.assertRaisesRegex(Refused, 'unsafe-members'):
            restore(self.vault, self.output, digest(body))

    def test_target_conflicts_and_mismatched_installations(self):
        with self.assertRaisesRegex(Refused, 'overlapping'):
            backup(self.state, self.state / 'vault')
        with self.assertRaisesRegex(Refused, 'occupied'):
            backup(self.state, self.root / 'layouts/occupied')
        backup(self.state, self.vault)
        with self.assertRaisesRegex(Refused, 'different-existing'):
            backup(self.paths['alice'], self.vault)
        self.output.mkdir()
        with self.assertRaises(FileExistsError):
            move_exclusive(self.vault, self.output)
        self.assertTrue(self.vault.is_dir())

    def test_lost_race_preserves_both_sides(self):
        def race(before, target):
            target.mkdir()
            (target / 'user-file').write_bytes(b'prior')
            move_exclusive(before, target)
        with patch('snapshots.move_exclusive', race), self.assertRaises(FileExistsError):
            backup(self.state, self.vault)
        self.assertEqual((self.vault / 'user-file').read_bytes(), b'prior')

    def test_linked_accounts_and_user_changes(self):
        with patch('snapshots.inventory') as scan:
            report = inventory(self.state)
            scan.side_effect = [report, {**report, 'sourceId': 'new'}]
            with self.assertRaisesRegex(Refused, 'source-changed'):
                backup(self.state, self.vault)
            self.assertFalse(self.vault.exists())
        if os.name == 'posix':
            self.output.symlink_to(self.state)
            with self.assertRaises(Refused):
                backup(self.output, self.vault)

    def test_replaced_content_not_persisted_even_in_staging(self):
        with self.assertRaisesRegex(Refused, 'before-copy'):
            copy_checked(self.state / 'session-board/records.json', self.output, '0' * 64)
        self.assertFalse(self.output.exists())
