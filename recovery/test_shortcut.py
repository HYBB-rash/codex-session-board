from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
import unittest

from fixtures.layouts import generate, put
from shortcut import shortcut


def local_link(arguments):
    target = b'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\x00'
    header = bytes.fromhex('4c0000000114020000000000c000000000000046') + pack('<I', 162) + bytes(52)
    body = pack('<7I', 29 + len(target), 28, 1, 0, 28, 0, 28 + len(target)) + target + b'\0'
    raw = arguments.encode('utf-16le')
    return header + body + pack('<H', len(raw) // 2) + raw + bytes(4)


class PreservedShortcuts(unittest.TestCase):
    def test_nonresolving_local_hints_are_never_authority(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            state = generate(root / 'fixtures')['windows']
            script = state / 'official/launch.ps1'
            args = f'-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "{script}"'
            for name, value in [('expected', args), ('custom', args + ' custom-user-argument')]:
                link = root / (name + '.lnk')
                data = local_link(value)
                put(link, data)
                report = shortcut(state, link)
                self.assertTrue(report['targetMatches'])
                self.assertEqual(report['argumentsMatch'], name == 'expected')
                self.assertNotIn('custom-user-argument', str(report))
                self.assertTrue(report['preserve'])
                self.assertEqual(link.read_bytes(), data)
            link = root / 'fixtures/Users/win/Desktop/custom.lnk'
            self.assertEqual(shortcut(state, link)['state'], 'unknown-preserve')
