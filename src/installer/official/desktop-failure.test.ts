import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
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

test("a missing client and an unavailable workspace give different recovery steps", (t) => {
    const missing = Object.assign(new Error("missing file"), {
        code: "ENOENT",
        path: "/usr/lib/chatgpt/resources",
    });
    assert.ok(!failure(missing).text.includes(missing.message));
    assert.ok(failure(new Error("ENOENT: /usr/lib/chatgpt")).text.includes("ENOENT"));
    const before = getLocale();
    t.after(() => setLocale(before));
    for (const [language, disconnected, login, port, unsupported] of [
        ["en-US", "not connected", "Sign in", "local debugging port", "Unsupported version"],
        ["zh-CN", "尚未连接", "原版登录", "关闭本机调试端口", "暂未适配"],
    ] as const) {
        setLocale(language);
        const { title, text } = failure(boardUnavailable("trace"));
        assert.ok(title.includes(disconnected));
        assert.ok(text.includes(login));
        assert.ok(text.includes(port));
        assert.ok(text.includes("trace"));
        assert.ok(failure(rejectedBuild("26.1.3", "detail")).title.includes(unsupported));
    }
});
