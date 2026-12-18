import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const timeoutMs = 20_000;
const browser =
    process.env.BOARD_TEST_BROWSER ??
    (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        : "google-chrome");

function traceRequests(server) {
    const requests = {};
    const files = new Set([
        "/",
        "/mcp.html",
        "/board.js",
        "/observer.js",
        "/sw.js",
        "/desktop-board.js",
        "/publication.js",
    ]);
    const start = performance.now();
    server.prependListener("request", (request, response) => {
        if (request.method !== "GET" || !files.has(request.url)) return;
        requests[request.url] ??= { started: 0, completed: 0 };
        const row = requests[request.url];
        row.started++;
        row.startMs = Math.round(performance.now() - start);
        response.once("finish", () => {
            row.status = response.statusCode;
            row.endMs = Math.round(performance.now() - start);
            row.completed++;
        });
    });
    return requests;
}

function digest(text) {
    return {
        bytes: Buffer.byteLength(text),
        sha256: createHash("sha256").update(text).digest("hex"),
    };
}

function browserFailure(run, output) {
    if (run.elapsedMs >= timeoutMs) return "timeout";
    if (
        !Number.isFinite(run.elapsedMs) ||
        run.elapsedMs < 0 ||
        run.killed !== false ||
        run.errorCode != null ||
        run.exitCode !== 0 ||
        run.signal !== null
    )
        return "browser-error";
    const root = run.requests["/"];
    if (!root?.completed || root.status !== 200) return "not-served";
    if (output !== "passed") return output;
}

function readOutput(stdout, tag) {
    const matches = [...stdout.matchAll(/<output\b[^>]*>([^<]*)<\/output>/gu)];
    if (!matches.length) return { output: "missing-output" };
    if (matches.length !== 1 || stdout.match(/<output\b/gu).length !== 1)
        return { output: "ambiguous-output" };
    if (!matches[0][0].startsWith(tag)) return { output: "wrong-output" };
    const value = matches[0][1];
    if (value === "passed") return { output: "passed" };
    if (value === "waiting") return { output: "pending" };
    return { output: "assertion", value };
}

export function inspectBrowser(run, tag) {
    const { output, value } = readOutput(run.stdout, tag);
    return { output, value, reason: browserFailure(run, output) };
}

function startBrowser(server, home, budgetMs) {
    const { PATH, LANG, LC_ALL, TMPDIR, TZ } = process.env;
    const env = process.platform === "linux" ? { PATH, LANG, LC_ALL, TMPDIR, TZ } : process.env;
    return execute(
        browser,
        [
            "--headless",
            "--dump-dom",
            "--no-proxy-server",
            `--virtual-time-budget=${budgetMs}`,
            `--user-data-dir=${join(home, "profile")}`,
            `http://127.0.0.1:${server.address().port}/`,
        ],
        {
            timeout: timeoutMs,
            env: {
                ...env,
                HOME: home,
                XDG_CONFIG_HOME: join(home, "config"),
                CHROME_CONFIG_HOME: join(home, "config"),
                XDG_DATA_HOME: join(home, "data"),
                XDG_STATE_HOME: join(home, "state"),
                XDG_CACHE_HOME: join(home, "cache"),
            },
        },
    );
}

async function launch(context, server, budgetMs) {
    const requests = traceRequests(server);
    await new Promise((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
    context.after(
        () =>
            new Promise((done) => {
                server.close(done);
                server.closeAllConnections();
            }),
    );
    const home = await mkdtemp(join(tmpdir(), "board-interaction-"));
    context.after(() => rm(home, { recursive: true, force: true }));
    const startedAt = new Date().toISOString();
    const start = performance.now();
    const command = startBrowser(server, home, budgetMs);
    const child = command.child;
    const stop = setTimeout(() => child.kill("SIGKILL"), timeoutMs + 1000);
    const result = await command.catch((error) => error).finally(() => clearTimeout(stop));
    return {
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        startedAt,
        pid: child.pid,
        profileSha256: digest(basename(home)).sha256,
        timeoutMs,
        budgetMs,
        elapsedMs: performance.now() - start,
        exitCode: child.exitCode,
        signal: child.signalCode,
        killed: child.killed,
        errorCode: result.code ?? null,
        requests,
    };
}

async function check(context, server, tag, budgetMs) {
    const run = await launch(context, server, budgetMs);
    const { stdout, stderr, ...observation } = run;
    const { output, value, reason } = inspectBrowser(run, tag);
    if (!reason) return;
    console.error(
        JSON.stringify({
            phase: "board-browser",
            test: context.name,
            reason,
            output,
            ...observation,
            stdout: digest(stdout),
            stderr: digest(stderr),
            socketPathTooLong: stderr.includes("Socket path too long"),
        }),
    );
    if (output === "assertion") assert.equal(value, "passed");
    throw Error(`board browser ${reason}; see board-browser event`);
}

export function browserFixture(context) {
    const tag = `<output data-fixture="${randomUUID()}">`;
    let used = false;
    return {
        waiting: `${tag}waiting</output>`,
        run(server, budget = 8000) {
            assert(!used, "fixture already launched");
            used = true;
            return check(context, server, tag, budget);
        },
    };
}
