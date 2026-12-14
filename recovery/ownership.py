"""Enforce current-user ownership on disk, including native Windows access control."""
import ctypes as c
from functools import cache
import os


def fixed_ntfs(anchor):
    kernel = c.windll.kernel32
    root = c.c_wchar_p(anchor)
    if kernel.GetDriveTypeW(root) != 3:
        return False
    filesystem = c.create_unicode_buffer(64)
    if not kernel.GetVolumeInformationW(root, None, 0, None, None, None, filesystem, len(filesystem)):
        raise c.WinError()
    return filesystem.value.casefold() == 'ntfs'


def windows_attributes(path):
    attributes = c.windll.kernel32.GetFileAttributesW(c.c_wchar_p(str(path)))
    if attributes == -1:
        raise c.WinError()
    return attributes


def sid_string(pointer):
    text = c.c_void_p()
    if not c.windll.advapi32.ConvertSidToStringSidW(c.c_void_p(pointer), c.byref(text)):
        raise c.WinError()
    try:
        return c.wstring_at(text)
    finally:
        c.windll.kernel32.LocalFree(text)


@cache
def current_owner():
    if os.name == 'posix':
        return os.geteuid()
    if os.name != 'nt':
        raise OSError('unsupported-owner-check')
    adv = c.windll.advapi32
    token = c.c_void_p()
    if not adv.OpenProcessToken(c.c_void_p(-1), 8, c.byref(token)):
        raise c.WinError()
    try:
        size = c.c_uint()
        adv.GetTokenInformation(token, 1, None, 0, c.byref(size))
        data = c.create_string_buffer(size.value)
        if not adv.GetTokenInformation(token, 1, data, size, c.byref(size)):
            raise c.WinError()
        return sid_string(c.c_void_p.from_buffer(data).value)
    finally:
        c.windll.kernel32.CloseHandle(token)


def restricted_grant(identity, current):
    return identity in (current, 'S-1-5-18', 'S-1-5-32-544', 'S-1-3-4', 'S-1-3-0')


def private_dacl(acl, current):
    if not acl.value:
        return False
    count = c.c_ushort.from_address(acl.value + 4).value
    for index in range(count):
        pointer = c.c_void_p()
        if not c.windll.advapi32.GetAce(acl, index, c.byref(pointer)):
            raise c.WinError()
        kind = c.c_ubyte.from_address(pointer.value).value
        if kind == 1:
            continue
        if kind != 0 or not restricted_grant(sid_string(pointer.value + 8), current):
            return False
    return True


def is_current(path, info, private=False):
    current = current_owner()
    if os.name == 'posix':
        return info.st_uid == current and (not private or not info.st_mode & 0o077)
    owner, acl, descriptor = c.c_void_p(), c.c_void_p(), c.c_void_p()
    error = c.windll.advapi32.GetNamedSecurityInfoW(c.c_wchar_p(str(path)), 1, 5, c.byref(owner), None,
                                                   c.byref(acl), None, c.byref(descriptor))
    if error:
        raise c.WinError(error)
    try:
        return (owner.value and sid_string(owner.value) == current and
                (not private or private_dacl(acl, current)))
    finally:
        c.windll.kernel32.LocalFree(descriptor)
