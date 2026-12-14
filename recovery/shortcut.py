"""Read local Shell Link hints as bytes. Never resolve, run, save or authorize a shortcut."""
import os
from pathlib import PureWindowsPath
import struct

from files import canonical, digest, fingerprint, opened, require, Refused


def local_strings(raw):
    require(len(raw) >= 76 and raw[:20] == bytes.fromhex('4c0000000114020000000000c000000000000046'), 'shell-header')
    flags, = struct.unpack_from('<I', raw, 20)
    require(flags & 2 and flags & 32 and not flags & 256, 'no-local-command')
    pos = 76
    if flags & 1:
        pos += 2 + struct.unpack_from('<H', raw, pos)[0]
    size, header, kind = struct.unpack_from('<III', raw, pos)
    require(kind == 1 and 28 <= header <= size <= len(raw) - pos, 'unsupported-link-info')
    data = raw[pos:pos + size]
    pos += size

    def text(index):
        offset, = struct.unpack_from('<I', data, index)
        require(header <= offset < size, 'bad-link-offset')
        step = 2 if index >= 28 else 1
        for end in range(offset, size, step):
            if data[end:end + step] == bytes(step):
                return data[offset:end].decode('utf-16le' if step == 2 else 'ascii')
        raise Refused('bad-link-string')

    target = text(28) + text(32) if header >= 36 else text(16) + text(24)
    strings = {}
    for field in (4, 8, 16, 32, 64):
        if flags & field:
            count, = struct.unpack_from('<H', raw, pos)
            pos += 2
            end = pos + count * (2 if flags & 128 else 1)
            require(end <= len(raw), 'bad-link-length')
            strings[field] = raw[pos:end].decode('utf-16le' if flags & 128 else 'ascii')
            pos = end
    return target, strings[32]


def shortcut(state, link):
    script = canonical(state) / 'official/launch.ps1'
    path = canonical(link)
    require(path.suffix.lower() == '.lnk', 'expected-lnk')
    with opened(path) as stream:
        data = stream.read(1024**2 + 1)
    require(len(data) <= 1024**2, 'oversize-link')
    report = dict(shortcutSha256=digest(data), scriptSha256=fingerprint(script), preserve=True, cutover=False)
    try:
        target, arguments = local_strings(data)
    except (Refused, UnicodeError, struct.error):
        return dict(**report, state='unknown-preserve')
    command = PureWindowsPath(os.environ.get('SystemRoot', 'C:/Windows')) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    expected = f'-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "{script}"'
    return dict(**report, state='recorded-hints-only', targetMatches=PureWindowsPath(target) == command,
                argumentsMatch=arguments == expected)
