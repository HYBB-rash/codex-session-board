import assert from "node:assert/strict";
import test from "node:test";
import { boardUnavailable, desktopFailure } from "./desktop-failure.js";

function failure(message: string) {
    return desktopFailure(new Error(message), "start", "1.0.0", ["26.1.2"]);
}

test("unlisted client versions are distinct from known versions with invalid registration or signatures", () => {
    for (const message of [
        "官方 chatgpt RPM 26.1.3 尚未通过兼容性验证，请从原版入口打开。",
        "Windows 官方 Codex 26.1.3.0 注册、签名或版本不匹配，请从官方图标启动。",
        "此 macOS 构建 26.1.3 未通过完整性或兼容性检查，请从官方图标启动。",
    ]) {
        const { title, text, confirm } = failure(message);
        assert.match(title, /暂未适配/);
        assert.match(text, /26\.1\.3/);
        assert.match(text, /26\.1\.2/);
        assert.match(text, /继续使用原版/);
        assert.equal(confirm, undefined);
    }
    const known = failure("此 macOS 构建 26.1.2 未通过完整性或兼容性检查，请从官方图标启动。");
    assert.doesNotMatch(known.title, /暂未适配/);
    assert.match(known.text, /完整性/);
});

test("a missing client and an unavailable workspace give different recovery steps", () => {
    assert.match(failure("ENOENT: lstat '/usr/lib/chatgpt/resources'").title, /安装/);
    const { title, text } = desktopFailure(boardUnavailable("trace"), "start", "1.0.0", []);
    assert.match(title, /尚未连接/);
    assert.match(text, /原版登录/);
    assert.match(text, /关闭本机调试端口/);
    assert.doesNotMatch(text, /暂未适配/);
});
