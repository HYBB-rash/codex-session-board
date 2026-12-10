import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

export async function withPeerAppServer(run) {
    const binary = resolve(process.env.CODEX_ENHANCER_SOURCE, "resources", "codex");
    const peer = spawn(binary, ["app-server", "--listen", "stdio://"], {
        env: { ...process.env, CODEX_HOME: resolve("state/codex-home") },
        stdio: ["pipe", "pipe", "inherit"],
    });
    const stopped = new Promise((done) => peer.once("close", done));
    const write = (message) => peer.stdin.write(`${JSON.stringify(message)}\n`);
    const lines = createInterface({ input: peer.stdout });
    const messages = lines[Symbol.asyncIterator]();
    const notifications = [];
    let sequence = 0;

    async function receive(matches) {
        for (;;) {
            const line = await messages.next();
            assert(!line.done, "peer App Server exited before responding");
            const response = JSON.parse(line.value);
            if (matches(response)) return response;
            if (response.method) notifications.push(response);
        }
    }

    async function request(method, params) {
        const id = ++sequence;
        write({ id, method, params });
        const response = await receive((message) => message.id === id);
        assert.equal(response.error, undefined, `${method}: ${JSON.stringify(response.error)}`);
        return response.result;
    }

    async function completeTurn(threadId, prompt) {
        const { turn } = await request("turn/start", {
            threadId,
            input: [{ type: "text", text: prompt }],
        });
        const finished = (message) =>
            message.method === "turn/completed" && message.params.turn.id === turn.id;
        const completion = notifications.find(finished) ?? (await receive(finished));
        assert.equal(completion.params.turn.status, "completed");
        return turn.id;
    }

    const timeout = setTimeout(() => peer.kill(), 45000);
    try {
        await request("initialize", {
            clientInfo: { name: "native-peer-acceptance", version: "1.0" },
        });
        write({ method: "initialized" });
        return await run({ request, completeTurn, pid: peer.pid });
    } finally {
        clearTimeout(timeout);
        lines.close();
        peer.kill();
        await stopped;
    }
}
