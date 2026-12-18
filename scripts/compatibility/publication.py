"""Check an externally pinned Fedora distribution. Never import the archive's Python code."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path, PurePosixPath
import json
import re
import sys
import tarfile

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "acceptance"))
from delivery_checks import OFFICIAL_RUNTIME, unexpected_entry
from release_identity import VERSION_FILE, fingerprint, need, open_archive, relative_file, sha_format


def unpack(path, pin, dest):
    data = path.read_bytes()
    need(sha_format(pin) and sha256(data).hexdigest() == pin, "unexpected publication digest")
    manifest, files, version_file, plugin, entries, _ = open_archive(BytesIO(data))
    version = manifest["version"]
    need(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "not a stable release")
    name = f"session-board-{version}-linux-x86_64"
    need(path.name == name + ".tar.gz" and manifest["platform"] == "linux-x86_64", "wrong distribution")
    need(manifest["schema"] == 1 and manifest.get("windowProtocol") == 2 and
         manifest.get("sessionProtocol") == 1 and "inPlaceProtocol" not in manifest, "wrong protocol")
    need(version_file == f"{version}\n".encode() and plugin == version, "version mismatch")
    need(not any(map(unexpected_entry, entries)), "unexpected distribution entry")
    runtime = {file[5:]: value for file, value in files.items() if file.startswith("dist/")}
    required = OFFICIAL_RUNTIME | {"installer/official-rpm.js", "installer/official/linux-command.js"}
    need(required.issubset(runtime) and VERSION_FILE in runtime, "missing runtime")
    pairs = [(relative_file(e["path"]).as_posix(), e["sha256"]) for e in manifest["files"]]
    need(len(pairs) == len(runtime) and dict(pairs) == runtime, "runtime digest mismatch")
    dest.mkdir(mode=0o700)
    with tarfile.open(fileobj=BytesIO(data), mode="r:gz") as archive:
        for member in archive:
            tail = relative_file(member.name).relative_to(PurePosixPath(name))
            if not member.isfile() or not (tail == PurePosixPath("release.json") or tail.parts[0] == "dist"):
                continue
            out = dest / tail
            out.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as stream, out.open("xb") as target:
                target.write(stream.read())
    return dict(version=version, release=sha256((dest / "release.json").read_bytes()).hexdigest(),
                runtimeSha256=fingerprint(runtime))


if __name__ == "__main__":
    print(json.dumps(unpack(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]))))
