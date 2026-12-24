const { app, BrowserWindow, ipcMain, protocol } = require("electron");
const { readFileSync, readdirSync } = require("node:fs");
const { resolve } = require("node:path");

protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true } },
]);

const profile = process.argv[2];
const disconnect = process.argv[3] === "--disconnect";
if (!profile || readdirSync(profile).length)
    throw new Error("Pass an empty temporary directory for Electron user data");
app.setPath("userData", resolve(profile));
app.disableHardwareAcceleration();
const timeout = setTimeout(
    () => {
        console.error("Preload acceptance timed out");
        app.exit(1);
    },
    disconnect ? 45000 : 20000,
);

app.whenReady()
    .then(async () => {
        protocol.handle(
            "app",
            () =>
                new Response(
                    "<nav><button data-sidebar-destination>Chats</button></nav><main data-app-shell-workspace></main>",
                    {
                        headers: { "Content-Type": "text/html" },
                    },
                ),
        );
        const window = new BrowserWindow({
            show: false,
            ...(disconnect && { width: 1440, height: 900 }),
            webPreferences: {
                preload: resolve(
                    __dirname,
                    disconnect ? "preload-disconnect-fixture.cjs" : "preload-reentry-fixture.cjs",
                ),
                sandbox: true,
                contextIsolation: true,
                backgroundThrottling: false,
                offscreen: disconnect,
            },
        });
        if (disconnect) {
            const { files } = require("../dist/extensions/fixture-host.js").fixtureHost();
            ipcMain.handle("fixture:files", (_event, { method, params }) => files(method, params));
        }
        ipcMain.handle("fixture:deliver", (event, channel, payload) => {
            event.sender.send(channel, payload);
        });
        ipcMain.on("fixture:check", (_event, check) => console.log(JSON.stringify(check)));
        ipcMain.once("fixture:result", (_event, { checks, error }) => {
            clearTimeout(timeout);
            console.log(
                JSON.stringify({
                    total: checks.length,
                    failed: checks.filter((check) => !check.pass).length,
                    error,
                }),
            );
            app.exit(error || checks.some((check) => !check.pass) ? 1 : 0);
        });
        await window.loadURL("app://-/index.html");
        window.webContents.send("fixture:start", readFileSync("dist/runtime/preload.js", "utf8"));
    })
    .catch((error) => {
        console.error(error);
        app.exit(1);
    });
