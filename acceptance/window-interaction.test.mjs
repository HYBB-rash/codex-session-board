import { test } from "node:test";

test("the desktop menu, drawer, focus mode and native input share one interaction boundary", async (context) => {
    try {
        await import("./verify-host-mount.mjs");
    } catch (error) {
        if (
            process.env.BOARD_TEST_BROWSER ||
            error.code !== "ENOENT" ||
            error.path !== "google-chrome"
        )
            throw error;
        context.skip(
            "Set BOARD_TEST_BROWSER to run the desktop interaction fixture without google-chrome on PATH",
        );
    }
});
