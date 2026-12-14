import json
from contextlib import closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from layouts import FAULTS, THREAD, digest, generate


def read(file):
    return json.loads(file.read_bytes())


class FrozenLayouts(unittest.TestCase):
    def setUp(self):
        space = TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.root = Path(space.name)

    def test_same_key_distinct_users_and_installations(self):
        paths = generate(self.root / 'normal')
        notes = set()
        for name, state in paths.items():
            if name == 'system':
                continue
            board = state / 'session-board'
            notes.add(next(iter(read(board / 'records.json').values()))[THREAD]['note'])
            self.assertEqual(next(iter(read(board / 'cloud-writes.json').values()))[0]['id'], THREAD)
        self.assertEqual(len(notes), 7)
        with self.assertRaises(FileExistsError):
            generate(self.root / 'normal')
        self.assertEqual(read(self.root / 'normal/occupied/session-board/records.json'), {'user': 'retain target'})

    def test_external_credential_boundary_and_custom_shortcut(self):
        root = self.root / 'normal'
        paths = generate(root)
        self.assertTrue((paths['preview'] / 'codex-home/auth.json').is_file())
        self.assertEqual((root / 'Users/win/Desktop/custom.lnk').read_bytes(), b'preserve custom')
        self.assertTrue((paths['windows'] / 'official/launch.ps1').is_file())

    def test_committed_note_exists_only_in_wal(self):
        db = generate(self.root / 'wal')['unpacked'] / 'session-board/status.sqlite3'
        query = 'SELECT id,note FROM notes'
        with closing(sqlite3.connect(db.as_uri() + '?immutable=1', uri=True)) as main:
            self.assertEqual(main.execute(query).fetchall(), [])
        with closing(sqlite3.connect(db.as_uri() + '?mode=ro', uri=True)) as live:
            self.assertEqual(live.execute(query).fetchall(), [(THREAD, 'committed via WAL')])

    def test_receipts_and_damage_are_distinguishable(self):
        for fault in FAULTS:
            paths = generate(self.root / fault, fault)
            for name in ('system', 'preview', 'mac-bundle', 'mac-metadata'):
                state = paths[name]
                system = name == 'system'
                file = state / ('installation.json' if system else 'install.json')
                with self.subTest(fault=fault, layout=name):
                    if fault == 'corrupt':
                        self.assertRaises(json.JSONDecodeError, read, file)
                        continue
                    data = read(file)
                    archive = state / 'original.asar' if system else Path(data['backup']['archive'])
                    self.assertEqual(archive.is_file(), fault != 'missing')
                    if archive.is_file():
                        expected = data['original']['sha256'] if system else data['files']['archive']['originalSha256']
                        self.assertEqual(digest(archive.read_bytes()) == expected, fault != 'mismatch')
                    if system:
                        self.assertEqual(data['package'].startswith('chatgpt-'), fault != 'foreign')
                        self.assertEqual(data['phase'] == 'removing', fault == 'interrupted')
                    else:
                        self.assertEqual(Path(data['target']['path']).parent == state, fault != 'foreign')
                        if name.startswith('mac'):
                            self.assertEqual((state / '.mac-copy/pending.json').exists(), fault == 'interrupted')
