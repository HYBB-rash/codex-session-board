from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from files import Refused, opened


class ReadIdentity(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name).resolve() / 'input.json'
        self.path.write_bytes(b'untouched')

    def opened_stat(self, *clock):
        info = self.path.lstat()
        fields = {name: getattr(info, name) for name in ('st_size', 'st_ino', 'st_dev', 'st_nlink', 'st_mtime_ns')}
        return patch('files.os.fstat', side_effect=[SimpleNamespace(**fields, st_ctime_ns=n) for n in clock])

    def test_descriptor_and_path_change_clocks_can_have_distinct_origins(self):
        with self.opened_stat(25, 25), opened(self.path) as stream:
            self.assertEqual(stream.read(), b'untouched')

    def test_descriptor_change_remains_fatal_even_if_path_timestamps_match(self):
        with self.opened_stat(25, 26), self.assertRaisesRegex(Refused, 'changed-during-read'):
            with opened(self.path) as stream:
                stream.read()

    def test_rewrite_between_read_and_confirmation_is_rejected(self):
        with self.assertRaisesRegex(Refused, 'changed-during-read'):
            with opened(self.path) as stream:
                self.assertEqual(stream.read(), b'untouched')
                self.path.write_bytes(b'different size')
        self.assertEqual(self.path.read_bytes(), b'different size')
