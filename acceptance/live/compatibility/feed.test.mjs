import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchPackage, readFeed } from "../../../scripts/compatibility/feed.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "feed-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const feed = {
        file: "chatgpt-1.2.3-1.x86_64.rpm",
        version: "1.2.3",
        size: 4,
        sha256: sha256("safe"),
        url: "https://persistent.oaistatic.com/codex-app-prod/linux/rpm/x86_64",
    };
    const folder = join(root, "packages", feed.sha256);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return { root, feed, file: join(folder, feed.file) };
}
test("a cache hit must still match signed metadata; a corrupt entry cannot trigger a replacement or an alternate URL", (t) => {
    const { feed, file, root } = fixture(t);
    writeFileSync(file, "safe");
    const read = (item = feed) => fetchPackage(root, root, item);
    assert.equal(read(), file);
    for (const changed of [
        { url: "https://other.invalid" },
        { file: "../other" },
        { version: "../1.2.3" },
        { size: 3 },
    ]) {
        assert.throws(() => read({ ...feed, ...changed }));
    }
    writeFileSync(file, "evil");
    assert.throws(() => read(), /digest/);
    rmSync(file);
    writeFileSync(join(root, "other"), "safe");
    symlinkSync(join(root, "other"), file);
    assert.throws(() => read());
});
test("repository data cannot self-authorize an update, even if readable and locally cached", (t) => {
    const { root } = fixture(t);
    mkdirSync(join(root, "feed"));
    writeFileSync(join(root, "feed/repomd.xml"), "<repomd/>");
    writeFileSync(join(root, "feed/repomd.xml.asc"), "unverified");
    assert.throws(() => readFeed(root, "verify"));
});
test("reject different package, external location, ambiguous entry or compressed index replacement independently of signature parsing", () => {
    const result = spawnSync(
        "python3",
        [
            "-IB",
            "-c",
            `
from pathlib import Path
from tempfile import TemporaryDirectory
import runpy, gzip, hashlib
api=runpy.run_path("scripts/compatibility/feed.py")
digest="a"*64
body=f'<package type="rpm"><name>chatgpt</name><arch>x86_64</arch><version epoch="0" ver="1.2.3" rel="1"/><checksum type="sha256">{digest}</checksum><size package="4"/><location href="chatgpt-1.2.3-1.x86_64.rpm"/></package>'
data=f"<metadata>{body}</metadata>"
assert api["package"](data)["sha256"] == digest
for bad in [data.replace("href=\\"chatgpt","href=\\"../chatgpt"),data.replace("x86_64","arm64"),data.replace(body,body+body),data.replace("sha256","sha1"),data.replace("rel=\\"1","rel=\\"2")]:
    try: api["package"](bad)
    except ValueError: continue
    raise RuntimeError("accepted unsupported metadata")
with TemporaryDirectory() as temp:
    folder=Path(temp)
    xml=data.encode()
    raw=gzip.compress(xml)
    sha=hashlib.sha256(raw).hexdigest()
    name=f"{sha}-primary.xml.gz"
    row=f'<repomd><revision>12</revision><data type="primary"><location href="repodata/{name}"/><checksum type="sha256">{sha}</checksum><open-checksum type="sha256">{hashlib.sha256(xml).hexdigest()}</open-checksum></data></repomd>'
    (folder/name).write_bytes(raw)
    assert api["primary"](row,folder,False)==("12",xml)
    (folder/name).write_bytes(raw+b"junk")
    try: api["primary"](row,folder,False)
    except ValueError: pass
    else: raise RuntimeError("changed primary")
`,
        ],
        { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
});
