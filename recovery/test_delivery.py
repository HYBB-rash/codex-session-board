import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from build import build, MODULES
from files import Refused, fingerprint
from fixtures.layouts import generate


class Standalone(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.app = self.root / 'kit.pyz'
        self.sha = build(self.app)
        self.paths = generate(self.root / 'case')

    def cli(self, *args, status=0):
        result = subprocess.run([sys.executable, '-I', '-B', self.app, *args], cwd=self.root,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, status, result.stderr)
        return json.loads(result.stderr if status == 1 else result.stdout)

    def test_reproducible_delivery_without_product_or_test_modules(self):
        self.assertEqual(self.sha, build(self.root / 'kit2.pyz'))
        self.assertEqual(self.sha, fingerprint(self.app))
        with self.assertRaises(Refused):
            build(self.app)
        with ZipFile(self.app) as archive:
            self.assertEqual(archive.namelist(), list(MODULES))
            self.assertIsNone(archive.testzip())

    def test_packaged_cli_rejects_different_targets_without_writing(self):
        vault = self.root / 'backup'
        state = self.paths['alice']
        pin = self.cli('backup', state, vault)['sha256']
        new = self.root / 'new'
        self.assertEqual(self.cli('diff', vault, new, '--sha256', pin)['destination'], 'absent')
        self.assertFalse(new.exists())
        target = self.paths['bob']
        before = self.cli('inventory', target)
        diff = self.cli('diff', vault, target, '--sha256', pin, status=2)
        self.assertEqual(diff['identity'], 'separate-installations')
        self.assertFalse(self.cli('restore', vault, target, '--sha256', pin, status=1)['cutover'])
        self.assertEqual(before, self.cli('inventory', target))
        result = self.cli('restore', vault, new, '--sha256', pin)
        self.assertEqual(result, self.cli('verify', new, '--kind', 'restore', '--sha256', result['sha256']))

    def test_unchanged_shortcuts_and_credentials(self):
        desktop = self.root / 'case/Users/win/Desktop'
        initial = {item.name: fingerprint(item) for item in desktop.iterdir()}
        roots = self.cli('discover', '--home', desktop.parent, '--state', self.paths['windows'],
                         '--system', self.paths['system'])
        self.assertEqual(len(roots['preserveEntries']), 2)
        self.assertEqual(self.cli('inspect', self.paths['windows'])['kind'], 'windows-launcher')
        self.cli('backup', self.paths['windows'], self.root / 'windows-backup')
        self.assertEqual(initial, {item.name: fingerprint(item) for item in desktop.iterdir()})
