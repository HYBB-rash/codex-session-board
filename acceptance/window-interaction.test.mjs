import { test } from "node:test";

test("the desktop host routes each gesture once and releases native input on close", async () => {
    await import("./verify-host-mount.mjs");
});
