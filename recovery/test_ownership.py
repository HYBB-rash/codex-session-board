import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from files import Refused
from fixtures.layouts import generate
from inventory import inventory
from ownership import restricted_grant
from snapshots import backup, verify


class OwnerBoundaries(unittest.TestCase):
    def test_dacl_allowlist(self):
        self.assertTrue(restricted_grant('S-1-5-32-544', 'alice'))
        self.assertTrue(restricted_grant('alice', 'alice'))
        self.assertFalse(restricted_grant('S-1-1-0', 'alice'))
        self.assertFalse(restricted_grant('bob', 'alice'))

    @unittest.skipUnless(os.name == 'posix', 'POSIX permissions')
    def test_foreign_user_public_members_and_native_output_are_refused(self):
        with TemporaryDirectory() as root:
            folder = Path(root).resolve()
            state = generate(folder / 'case')['alice']
            with patch('ownership.current_owner', return_value=os.geteuid() + 1):
                with self.assertRaisesRegex(Refused, 'foreign-owner'):
                    inventory(state)
            for name in ('ChatGPT', 'Codex', 'user-data', 'Codex.app', 'WindowsApps', 'codex-home', '.codex'):
                with self.assertRaisesRegex(Refused, 'reserved-output'):
                    backup(state, folder / name)
            vault = folder / 'backup'
            pin = backup(state, vault)
            (vault / 'isolated/board/records.json').chmod(0o640)
            with self.assertRaisesRegex(Refused, 'private-file'):
                verify(vault, pin)
