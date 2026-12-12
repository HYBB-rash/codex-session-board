const assert = require("node:assert/strict");
const { existsSync, writeFileSync } = require("node:fs");
const { networkInterfaces } = require("node:os");
const { ipcMain } = require("electron");
assert.equal(process.env.HOME, "/home/tester");
assert.equal(process.cwd(), "/home/tester/runtime/state/test-app");
assert.ok(existsSync("/run/.containerenv"));
assert.ok(
    Object.values(networkInterfaces())
        .flat()
        .every((x) => x.internal),
);
const marker = "/home/tester/delay-one-save";
const observed = "/home/tester/save-reached-storage";
const release = "/home/tester/release-old-save";
const install = ipcMain.handle;
ipcMain.handle = function (channel, handler) {
    if (channel !== "codex_desktop:message-from-view") return install.call(this, channel, handler);
    return install.call(this, channel, async function (event, message, ...args) {
        const command = message?.request?.params?.command;
        if (
            message?.request?.method === "command/exec" &&
            command?.[3] === "enhancer-ledger-publication" &&
            /\/enhancer-todos-v1-[a-f0-9]+$/.test(message.request.params.cwd) &&
            /^[a-f0-9-]+\.\d+\.json$/.test(command[6]) &&
            existsSync(marker) &&
            !existsSync(observed)
        ) {
            writeFileSync(observed, `${message.request.params.cwd}/${command[6]}`);
            for (let i = 0; i < 80 && !existsSync(release); i++)
                await new Promise((r) => setTimeout(r, 50));
            assert.ok(existsSync(release), "test releases delayed publish before timeout");
        }
        return handler.call(this, event, message, ...args);
    });
};
require("./dist/runtime/main.js");
