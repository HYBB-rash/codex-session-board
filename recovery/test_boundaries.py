import ctypes
import os
from pathlib import Path, PureWindowsPath
import runpy
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from files import Refused, directory, plain, validate_windows_path
from fixtures.layouts import generate
from inventory import inventory
from ownership import current_owner, fixed_ntfs
from receipts import discovered, inspect, verify_copy
from snapshots import backup, check_windows_length, restore, verify


class RecoveryBoundaries(unittest.TestCase):
    def test_runtime_compatibility_is_checked_before_inventory(self):
        run = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['execute']
        with patch('sqlite3.sqlite_version_info', (3, 36, 0)), self.assertRaisesRegex(Refused, 'unsupported-sqlite'):
            run(None)
        with patch('sys.version_info', (3, 12)), patch('sys.platform', 'win32'), \
                self.assertRaisesRegex(Refused, 'unsupported-python'):
            run(None)

    def test_legacy_scope_and_signature_metadata(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            paths = generate(root / 'case')
            state = paths['mac-metadata']
            active = paths['unpacked'] / 'window-v2'
            active.mkdir(mode=0o700)
            with self.assertRaisesRegex(Refused, 'active-window'):
                inventory(active / 'session-board')
            report = discovered(root, [active], paths['system'])
            self.assertFalse(report['cutover'])
            self.assertIn(str(active), report['reviewRoots'])
            with self.assertRaisesRegex(Refused, 'reserved-output'):
                backup(state, root / 'window-v2')
            extra = next(state.glob('backups/*/app.asar.mac-signature')) / 'Contents/MacOS/unknown'
            extra.write_bytes(b'keep me')
            with self.assertRaisesRegex(Refused, 'mixed-mac-signature'):
                verify_copy(state)
            self.assertIn('mixed-mac-signature-materials', inspect(state)['issues'])
            self.assertEqual(extra.read_bytes(), b'keep me')
            self.assertFalse(inventory(state)['cutover'])

    def test_windows_stage_length_counts_utf16_and_never_shortens_members(self):
        member = {'name': 'host/' + 'a' * 87 + '/' + 'x' * 51}
        parent = PureWindowsPath('C:/Users/ProbeUser/AppData/Local/Temp/ce-kit-abcdef12/drill/alice')
        check_windows_length(parent / ('.enhancer-recovery-' + 'a' * 16), [member])
        for name in ('.enhancer-recovery-' + 'a' * 36, '🗂' * 21):
            with self.assertRaisesRegex(Refused, 'shorter-private-output-required'):
                check_windows_length(parent / name, [member])
        self.assertEqual(len(member['name']), 144)

    def test_drive_must_be_local_fixed_ntfs(self):
        with patch('files.fixed_ntfs', return_value=False) as volume:
            for name in (r'\\server\data\case', r'\\?\C:\case', r'C:\x:stream', r'C:\name.', r'C:relative'):
                with self.assertRaisesRegex(Refused, 'local-windows'):
                    validate_windows_path(PureWindowsPath(name))
            volume.assert_not_called()
            with self.assertRaisesRegex(Refused, 'fixed-ntfs'):
                validate_windows_path(PureWindowsPath('D:/case'))
            volume.assert_called_once_with('D:\\')
        with patch.object(ctypes, 'windll', create=True) as win:
            kernel = win.kernel32
            kernel.GetDriveTypeW.return_value = 4
            self.assertFalse(fixed_ntfs('Z:\\'))
            kernel.GetVolumeInformationW.assert_not_called()
            kernel.GetDriveTypeW.return_value = 3
            for fs in ['NTFS', 'FAT32']:
                def answer(*args):
                    args[-2].value = fs
                    return 1
                kernel.GetVolumeInformationW.side_effect = answer
                self.assertEqual(fixed_ntfs('C:\\'), fs == 'NTFS')

    def test_reparse_flag_is_checked_even_if_lstat_would_resolve_the_target(self):
        with patch('files.os.name', 'nt'), patch('files.windows_attributes', return_value=stat.FILE_ATTRIBUTE_REPARSE_POINT), \
                self.assertRaisesRegex(Refused, 'link-or-reparse'):
            plain(SimpleNamespace())

    @unittest.skipUnless(sys.platform == 'win32', 'Requires Windows user SID, NTFS, DACL and a native junction')
    def test_native_windows_user_disk_and_junction(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            self.assertRegex(current_owner(), '^S-1-')
            self.assertTrue(fixed_ntfs(root.anchor))
            directory(root, private=True)
            case = generate(root / 'case')['windows']
            vault = root / 'vault'
            pin = backup(case, vault)
            self.assertFalse(verify(vault, pin)['inventory']['cutover'])
            self.assertTrue(restore(vault, root / 'detached', pin))
            (root / 'keep').mkdir(mode=0o700)
            shell = Path(os.environ['SystemRoot']) / 'System32/cmd.exe'
            subprocess.run([shell, '/d', '/c', 'mklink', '/J', 'junction', 'keep'], cwd=root,
                           capture_output=True, check=True)
            try:
                with self.assertRaisesRegex(Refused, 'link-or-reparse'):
                    restore(vault, root / 'junction/other', pin)
                self.assertFalse(list((root / 'keep').iterdir()))
            finally:
                (root / 'junction').rmdir()
