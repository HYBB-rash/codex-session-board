"""Strict filesystem operations for the standalone recovery kit."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import stat

from ownership import fixed_ntfs, is_current, windows_attributes


class Refused(ValueError):
    pass


def require(condition, reason):
    if not condition:
        raise Refused(reason)


def canonical(path):
    original = Path(path)
    require('..' not in original.parts, 'parent-traversal')
    result = original.absolute()
    if os.name == 'nt':
        validate_windows_path(result)
    return result


def validate_windows_path(path):
    drive = path.drive
    require(path.is_absolute() and len(drive) == 2 and drive[0].isascii() and drive[0].isalpha()
            and drive[1] == ':' and all(':' not in p and not p.endswith((' ', '.'))
            for p in path.parts[1:]), 'local-windows-path-required')
    require(fixed_ntfs(path.anchor), 'fixed-ntfs-required')


def plain(path):
    if os.name == 'nt':
        require(not windows_attributes(path) & stat.FILE_ATTRIBUTE_REPARSE_POINT, 'link-or-reparse-point')
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise Refused('link-or-reparse-point')
    return info


def directory(path, *, owned=True, private=False):
    require(path.is_absolute(), 'absolute-path-required')
    if os.name == 'nt':
        validate_windows_path(path)
    for item in (*reversed(path.parents), path):
        info = plain(item)
        require(stat.S_ISDIR(info.st_mode), 'invalid-directory')
    if owned:
        require(is_current(path, info, private), 'private-directory-required' if private else 'foreign-owner')
    return info


def present(path):
    try:
        directory(path.parent, owned=False)
        plain(path)
    except FileNotFoundError:
        return False
    return True


def read_stamp(info):
    return (info.st_dev, info.st_ino, info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


@contextmanager
def opened(path, *, owned=True):
    directory(path.parent, owned=owned)
    info = plain(path)
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'irregular-or-linked-file')
    if owned:
        require(is_current(path, info), 'foreign-owner')
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(path, flags), 'rb') as stream:
        start = os.fstat(stream.fileno())
        require(os.path.samestat(info, start) and start.st_nlink == 1 and
                (info.st_size, info.st_mtime_ns) == (start.st_size, start.st_mtime_ns), 'replaced-before-read')
        yield stream
        finish = os.fstat(stream.fileno())
        end = plain(path)
        require(read_stamp(start) == read_stamp(finish) and read_stamp(info) == read_stamp(end),
                'changed-during-read')
        if owned:
            require(is_current(path, end), 'foreign-owner')


def encode(data):
    return json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def decode(data):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), 'duplicate-key')
        return result
    try:
        return json.loads(data.decode('utf-8'), object_pairs_hook=unique)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as error:
        raise Refused('invalid-json') from error


def document(file, *, owned=True):
    with opened(file, owned=owned) as stream:
        raw = stream.read(16 * 1024**2 + 1)
    require(len(raw) <= 16 * 1024**2, 'oversize-receipt')
    value = decode(raw)
    require(isinstance(value, dict), 'object-required')
    return value


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(file, *, owned=True):
    with opened(file, owned=owned) as stream:
        hash_ = hashlib.sha256()
        while chunk := stream.read(1024**2):
            hash_.update(chunk)
        return hash_.hexdigest()
