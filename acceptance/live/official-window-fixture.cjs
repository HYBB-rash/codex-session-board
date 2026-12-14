const { app, protocol, BrowserWindow } = require("electron");
const { join } = require("node:path");

app.enableSandbox();
app.setPath("userData", join(process.env.HOME, "profile"));
app.commandLine.appendSwitch("remote-debugging-port", "0");
app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true } },
]);
app.whenReady().then(async () => {
    protocol.handle(
        "app",
        () =>
            new Response(
                "<!doctype html><main>window fixture</main><iframe src='about:blank'></iframe>",
                { headers: { "Content-Type": "text/html" } },
            ),
    );
    const win = new BrowserWindow({
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    await win.loadURL("app://-/index.html");
    process.stdin.on("data", () => app.quit());
    setTimeout(() => app.quit(), 45000).unref();
    console.log(`fixture-ready ${process.versions.electron}`);
});
