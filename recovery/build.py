"""Build one reproducible, dependency-free recovery zipapp with a detached checksum."""
import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo

from files import digest, opened, present, require
from snapshots import guarded_output, write_new


MODULES = ('__main__.py', 'files.py', 'inventory.py', 'receipts.py', 'snapshots.py', 'isolation.py', 'ownership.py',
           'shortcut.py')


def build(output):
    base = Path(__file__).resolve().parent
    target = guarded_output(output, [base])
    sidecar = target.with_name(target.name + '.sha256')
    require(target.suffix == '.pyz' and not present(target) and not present(sidecar), 'new-pyz-required')
    buffer = BytesIO()
    with ZipFile(buffer, 'w') as package:
        for name in MODULES:
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            with opened(base / name, owned=False) as stream:
                package.writestr(info, stream.read().replace(b'\r\n', b'\n'))
    data = buffer.getvalue()
    sha = digest(data)
    write_new(target, [data])
    write_new(sidecar, [f'{sha}  {target.name}\n'.encode()])
    return sha


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    print(build(parser.parse_args().output))
