"""Read a single signed Fedora x86_64 update record. No key import or installation."""

from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
import gzip
import io
import json
import re
import subprocess
import sys

BASE = "https://persistent.oaistatic.com/codex-app-prod/linux/rpm/x86_64"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def fetch(folder, path, limit):
    dest = folder / Path(path).name
    with dest.open("xb") as out:
        subprocess.run(["/usr/bin/curl", "-qfsS", "--proto", "=https", "--connect-timeout", "10",
                        "--max-time", "45", "--max-filesize", str(limit), f"{BASE}/{path}"],
                       stdout=out, check=True, timeout=50)


def read(folder, path, limit, online):
    if online:
        fetch(folder, path, limit)
    source = folder / Path(path).name
    require(source.is_file() and source.resolve() == source and source.stat().st_size <= limit,
            "Invalid repository metadata")
    return source.read_bytes()


def verify(folder, fingerprint, online):
    require(re.fullmatch("[A-F0-9]{40}", fingerprint), "Invalid signing identity")
    key = Path("/etc/pki/rpm-gpg") / f"RPM-GPG-KEY-chatgpt-{fingerprint}.asc"
    require(key.resolve() == key and key.stat().st_uid == 0 and not key.stat().st_mode & 0o022,
            "Expected the original system RPM public key")
    xml = read(folder, "repodata/repomd.xml", 262144, online)
    sig = read(folder, "repodata/repomd.xml.asc", 16384, online)
    with TemporaryDirectory() as home:
        ring = Path(home) / "key.gpg"
        subprocess.run(["/usr/bin/gpg", "--no-options", "--homedir", home, "--batch", "--output",
                        str(ring), "--dearmor", str(key)], check=True, timeout=10)
        signature = Path(home) / "signature"
        signature.write_bytes(sig)
        status = subprocess.check_output(["/usr/bin/gpgv", "--homedir", home, "--keyring", str(ring),
                                          "--status-fd", "1", str(signature), "-"], input=xml, timeout=10)
    valid, = [line.split() for line in status.decode().splitlines() if line.startswith("[GNUPG:] VALIDSIG ")]
    require(valid[2] == fingerprint and valid[6:] == ["4", "0", "1", "10", "00", fingerprint],
            "Wrong repository signing identity or algorithm")
    return xml


def primary(xml, folder, online):
    root = ElementTree.fromstring(xml)
    revision, = root.findall("{*}revision")
    require(re.fullmatch("[0-9]+", revision.text), "Invalid repository revision")
    item, = root.findall("{*}data[@type='primary']")
    loc, = item.findall("{*}location")
    packed, = item.findall("{*}checksum")
    opened, = item.findall("{*}open-checksum")
    path = loc.attrib["href"]
    require(packed.get("type") == opened.get("type") == "sha256" and
            re.fullmatch("repodata/[0-9a-f]{64}-primary[.]xml[.](gz|zst)", path),
            "Unexpected primary index")
    raw = read(folder, path, 1048576, online)
    require(sha256(raw).hexdigest() == packed.text == Path(path).name[:64], "Wrong primary digest")
    decoder = gzip.open
    if path.endswith(".zst"):
        from compression import zstd
        decoder = zstd.open
    with decoder(io.BytesIO(raw)) as stream:
        data = stream.read(4194305)
    require(len(data) <= 4194304 and sha256(data).hexdigest() == opened.text, "Wrong XML digest")
    return revision.text, data


def package(data):
    entry, = ElementTree.fromstring(data).findall("{*}package")
    name, = entry.findall("{*}name")
    arch, = entry.findall("{*}arch")
    version, = entry.findall("{*}version")
    digest, = entry.findall("{*}checksum")
    size, = entry.findall("{*}size")
    loc, = entry.findall("{*}location")
    value = version.attrib["ver"]
    require(entry.get("type") == "rpm" and name.text == "chatgpt" and arch.text == "x86_64" and
            version.get("epoch") == "0" and version.get("rel") == "1" and
            re.fullmatch("[0-9]+[.][0-9]+[.][0-9]+", value), "Unexpected package identity")
    filename = f"chatgpt-{value}-1.x86_64.rpm"
    length = int(size.attrib["package"])
    require(loc.get("href") == filename and digest.get("type") == "sha256" and
            re.fullmatch("[0-9a-f]{64}", digest.text) and 0 < length <= 2**30, "Unexpected package record")
    return dict(file=filename, size=length, sha256=digest.text, version=value)


if __name__ == "__main__":
    path, fingerprint, action = sys.argv[1:]
    require(action in ["download", "verify"], "Unknown repository action")
    folder = Path(path)
    online = action == "download"
    xml = verify(folder, fingerprint, online)
    revision, data = primary(xml, folder, online)
    print(json.dumps(dict(url=BASE, revision=revision, metadata=sha256(xml).hexdigest(), **package(data))))
