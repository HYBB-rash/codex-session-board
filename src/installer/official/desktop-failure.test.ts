import assert from "node:assert/strict";
import test from "node:test";
import { requireCompatibleBuild } from "../official-rpm.js";
import { boardUnavailable, desktopFailure } from "./desktop-failure.js";
import { rejectedBuild, safeFault } from "./proof.js";

function failure(error: Error) {
    return desktopFailure(error, "start", "1.0.0", ["26.1.2"]);
}

test("unlisted client versions are distinct from known versions with invalid registration or signatures", () => {
    for (const message of ["Unknown official client version", "未识别此版本"]) {
        const rejected = rejectedBuild("26.1.3.0", message);
        assert.equal(safeFault(rejected), "package");
        const { text, confirm } = failure(rejected);
        assert.match(text, /26\.1\.3\.0/);
        assert.match(text, /26\.1\.2/);
        assert.ok(!text.includes(message));
        assert.equal(confirm, undefined);
        assert.ok(failure(rejectedBuild("26.1.2", message)).text.includes(message));
    }
    const extra = new Error("此 macOS 构建 26.1.3 未通过完整性或兼容性检查，请从官方图标启动。");
    assert.equal(safeFault(extra), "other");
    assert.ok(failure(extra).text.includes(extra.message));
    assert.throws(() => requireCompatibleBuild("26.1.3"), {
        reason: "package",
        version: "26.1.3",
    });
});

test("a missing client and an unavailable workspace give different recovery steps", () => {
    const missing = Object.assign(new Error("missing file"), {
        code: "ENOENT",
        path: "/usr/lib/chatgpt/resources",
    });
    assert.ok(!failure(missing).text.includes(missing.message));
    assert.ok(failure(new Error("ENOENT: /usr/lib/chatgpt")).text.includes("ENOENT"));
    const { title, text } = desktopFailure(boardUnavailable("trace"), "start", "1.0.0", []);
    assert.match(title, /尚未连接/);
    assert.match(text, /原版登录/);
    assert.match(text, /关闭本机调试端口/);
    assert.doesNotMatch(text, /暂未适配/);
});
