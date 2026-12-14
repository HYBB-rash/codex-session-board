import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from distribution import CONTENTS, MODULES, build, digest, encode, verify
from fixtures.layouts import generate


class StandaloneDistribution(unittest.TestCase):
    def setUp(self):
        space = TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.root = Path(space.name).resolve()
        self.delivery = self.root / 'delivery'
        self.pin = build(self.delivery)

    def isolated(self, *args):
        process = subprocess.run([sys.executable, '-I', '-B', '-S', *args], cwd=self.root, capture_output=True,
                                 env={**os.environ, 'PATH': '', 'HOME': str(self.root), 'USERPROFILE': str(self.root)})
        self.assertEqual(process.returncode, 0, process.stderr)
        return process.stdout.decode().strip()

    def test_build_without_product_network_or_site_and_verify_before_running(self):
        source = self.root / 'recovery'
        source.mkdir(mode=0o700)
        for name in (*MODULES, 'build.py', 'distribution.py', 'README.md', 'README.zh.md'):
            raw = Path(__file__).with_name(name).read_bytes().replace(b'\r\n', b'\n')
            (source / name).write_bytes(raw.replace(b'\n', b'\r\n'))
        builder = source / 'distribution.py'
        other = self.root / 'independent'
        no_network = '''
import runpy, sys
def audit(event, args):
    if event.startswith('socket.') or event == 'subprocess.Popen':
        raise AssertionError(event)
sys.addaudithook(audit)
runpy.run_path(sys.argv.pop(1), run_name='__main__')
'''
        self.assertEqual(self.isolated('-c', no_network, builder, 'build', other), self.pin)
        trusted = self.root / 'trusted.py'
        trusted.write_bytes(builder.read_bytes())
        source.rename(self.root / 'no-longer-available')
        result = json.loads(self.isolated('-c', no_network, trusted, 'verify', other, '--sha256', self.pin))
        self.assertFalse(result['publisherAuthenticated'])
        self.assertFalse(result['cutover'])
        self.assertEqual(result['version'], self.isolated(other / 'kit.pyz', '--version'))
        self.assertEqual(result['kitSha256'], digest((self.delivery / 'kit.pyz').read_bytes()))
        state = generate(self.root / 'case')['windows']
        vault = self.root / 'vault'
        pin = json.loads(self.isolated('-c', no_network, other / 'kit.pyz', 'backup', state, vault))['sha256']
        result = json.loads(self.isolated('-c', no_network, other / 'kit.pyz', 'restore', vault,
                                          self.root / 'isolated', '--sha256', pin))
        self.assertFalse(result['cutover'])
        self.assertEqual(result['pending'], 1)

    def test_all_files_and_external_digest_are_mandatory(self):
        for name in CONTENTS:
            file = self.delivery / name
            original = file.read_bytes()
            file.write_bytes(original + b'altered')
            with self.assertRaisesRegex(ValueError, 'artifact-digest'):
                verify(self.delivery, self.pin)
            file.write_bytes(original)
        (self.delivery / 'extra').write_bytes(b'keep')
        with self.assertRaisesRegex(ValueError, 'unexpected-delivery-contents'):
            verify(self.delivery, self.pin)
        with self.assertRaisesRegex(ValueError, 'new-directory'):
            build(self.delivery)
        self.assertEqual((self.delivery / 'extra').read_bytes(), b'keep')

    def test_replaced_artifact_sidecar_and_manifest_cannot_override_pinned_digest(self):
        manifest = self.delivery / 'manifest.json'
        report = json.loads(manifest.read_bytes())
        data = b'unrecognized launch code'
        for name, raw in [('kit.pyz', data), ('kit.pyz.sha256', f'{digest(data)}  kit.pyz\n'.encode())]:
            (self.delivery / name).write_bytes(raw)
            report['files'][name] = dict(sha256=digest(raw), bytes=len(raw))
        manifest.write_bytes(encode(report))
        with self.assertRaisesRegex(ValueError, 'external-manifest-digest'):
            verify(self.delivery, self.pin)

    def test_refuse_linked_material_and_false_signature_claims(self):
        path = self.delivery / 'manifest.json'
        report = json.loads(path.read_bytes())
        report['publisherSignature'] = 'pretend'
        path.write_bytes(encode(report))
        with self.assertRaisesRegex(ValueError, 'inconsistent-manifest'):
            verify(self.delivery, digest(path.read_bytes()))
        os.link(path, self.root / 'external')
        with self.assertRaisesRegex(ValueError, 'untrusted-file'):
            verify(self.delivery, self.pin)

    def test_partial_delivery_cannot_replace_prior_files_or_block_a_retry(self):
        retry = self.root / 'retry'
        with patch('snapshots.move_exclusive', side_effect=InterruptedError), self.assertRaises(InterruptedError):
            build(retry)
        self.assertFalse(retry.exists())
        self.assertEqual(build(retry), self.pin)
        self.assertEqual(verify(retry, self.pin), verify(self.delivery, self.pin))

    def test_unapproved_module_or_import_stops_assembly(self):
        with patch('build.MODULES', (*MODULES, 'test_delivery.py')), self.assertRaisesRegex(ValueError, 'unexpected-module'):
            build(self.root / 'unsafe')
        self.assertFalse((self.root / 'unsafe').exists())
        from zipfile import ZipFile
        write = ZipFile.writestr

        def altered(archive, info, data):
            if info.filename == 'files.py':
                data += b'\nimport requests\n'
            write(archive, info, data)

        with patch.object(ZipFile, 'writestr', altered), self.assertRaisesRegex(ValueError, 'external-import'):
            build(self.root / 'external')
        self.assertFalse((self.root / 'external').exists())
