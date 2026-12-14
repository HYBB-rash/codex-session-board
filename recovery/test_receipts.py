from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fixtures.layouts import generate
from files import Refused
from receipts import discovered, inspect


class ReadOnlyEvidence(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()

    def test_layouts_and_separate_installations(self):
        paths = generate(self.base / 'case')
        kinds = {'alice': 'fedora-user', 'bob': 'fedora-user', 'preview': 'fedora-preview',
                 'mac-bundle': 'mac-bundle', 'mac-metadata': 'mac-metadata',
                 'unpacked': 'unpacked', 'windows': 'windows-launcher', 'system': 'fedora-system'}
        identities = set()
        for key, path in paths.items():
            with self.subTest(key=key):
                result = inspect(path)
                self.assertEqual(result['kind'], kinds[key])
                identities.add(result['sourceId'])
                self.assertFalse(result['cutover'])
        self.assertEqual(len(identities), len(paths))
        self.assertIn('release', inspect(paths['preview']))
        for user, count in [('alice', 4), ('bob', 3)]:
            result = discovered(self.base / 'case/home' / user, [paths['unpacked']], paths['system'])
            self.assertEqual(len(result['candidates']), count)
        self.assertEqual(len(discovered(self.base / 'case/Users/win', [], paths['system'])['preserveEntries']), 2)

    def test_bad_receipt_cannot_select_another_copy(self):
        for fault in ('missing', 'corrupt', 'foreign', 'mismatch'):
            paths = generate(self.base / fault, fault)
            with self.subTest(fault=fault):
                for key in ('mac-metadata', 'mac-bundle', 'preview'):
                    self.assertEqual(inspect(paths[key])['kind'], 'copy')
                self.assertNotIn('phase', inspect(paths['system']))
                if fault == 'mismatch':
                    self.assertIn('release-file-digest', inspect(paths['unpacked'])['issues'])

    def test_pending_is_not_committed_by_inspection(self):
        state = generate(self.base / 'interrupted', 'interrupted')['mac-bundle']
        pending = state / '.mac-copy/pending.json'
        original = pending.read_bytes()
        self.assertIn('check:.mac-copy', inspect(state)['issues'])
        self.assertEqual(pending.read_bytes(), original)

    def test_metadata_and_symlinks(self):
        paths = generate(self.base / 'case')
        state = paths['mac-metadata']
        next(state.rglob('CodeResources')).write_bytes(b'corrupt')
        self.assertIn('mac-metadata-digest', inspect(state)['issues'])
        with self.assertRaises(Refused):
            inspect(paths['preview'] / '..' / 'state')
