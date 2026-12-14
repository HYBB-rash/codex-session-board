from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest
from unittest.mock import patch

from files import Refused
from fixtures.layouts import generate, put
from isolation import isolate
from receipts import MAC, mac_storage, verify_copy
from snapshots import backup, move_exclusive


class RegisteredMacMaterials(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.paths = generate(self.base / 'case')

    @patch('isolation.native_checks', return_value='synthetic-signature-only')
    def test_old_materials_move_once_without_constructing_an_app(self, native):
        for kind in ('mac-bundle', 'mac-metadata'):
            state = self.paths[kind]
            vault = self.base / kind
            pin = backup(state, vault)
            inode = (state / MAC).stat().st_ino
            plan = isolate(state, vault, pin)
            self.assertFalse(plan['isolated'])
            stored = mac_storage(state)
            self.assertFalse(stored.exists())
            with self.assertRaisesRegex(Refused, 'review-current'):
                isolate(state, vault, pin, confirm='other')

            def interrupted(source, destination):
                if destination.name == 'original':
                    raise OSError('abrupt stop')
                move_exclusive(source, destination)

            with patch('isolation.move_exclusive', interrupted), self.assertRaises(OSError):
                isolate(state, vault, pin, confirm=plan['confirm'])
            self.assertEqual(isolate(state, vault, pin), plan)
            for _ in range(2):
                self.assertTrue(isolate(state, vault, pin, confirm=plan['confirm'])['isolated'])
            self.assertEqual(inode, (stored / 'copy').stat().st_ino)
            self.assertEqual(verify_copy(state)[0], kind)
            self.assertFalse((state / MAC).exists())
            self.assertTrue((stored / 'original').is_dir())

    @patch('isolation.native_checks', return_value='synthetic-signature-only')
    def test_conflicting_directory_interrupted_transaction_and_changed_backup(self, native):
        state = self.paths['mac-metadata']
        vault = self.base / 'vault'
        pin = backup(state, vault)
        mac_storage(state).mkdir(mode=0o700)
        put(mac_storage(state) / 'unrelated', b'keep')
        with self.assertRaisesRegex(Refused, 'unknown-isolation'):
            isolate(state, vault, pin)
        state = self.paths['mac-bundle']
        with self.assertRaisesRegex(Refused, 'mac-backup-mismatch'):
            isolate(state, vault, pin)
        put(state / '.mac-copy/pending.json', {})
        with self.assertRaisesRegex(Refused, 'unresolved-transaction'):
            isolate(state, vault, pin)

    @unittest.skipIf(sys.platform == 'darwin', 'inert materials must not run native host checks')
    def test_native_checks_cannot_be_bypassed_from_a_different_os(self):
        state = self.paths['mac-bundle']
        vault = self.base / 'vault'
        pin = backup(state, vault)
        with self.assertRaisesRegex(Refused, 'native-mac-required'):
            isolate(state, vault, pin)
        self.assertTrue((state / MAC).is_dir())
