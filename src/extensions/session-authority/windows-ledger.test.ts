import assert from "node:assert/strict";
import { test } from "node:test";
import { authorityIssue } from "../../i18n/wire/authority.js";
import { createDesktopConnection, localHostId } from "../desktop/connection.js";
import { hostId } from "../desktop/identity.js";
import { sha256Hex } from "../encoding.js";
import { createHostStore, isTaskConflict } from "./task-store.js";

const account = { accountId: "a", userId: "u" };
const scope = "f".repeat(64);
const path = "C:\\用户 '测试' $a\\.codex";
const session = crypto.randomUUID();
const sid = "S-1-5-21-14-22-38-1010";

function parseRequest(command: string[]) {
    assert.match(command[0] ?? "", /^C:\\Windows\\System32\\.*powershell\.exe$/);
    const script = command.at(-1) ?? "";
    assert.ok(!script.includes(path) && !script.includes("private-note"));
    const input = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(script)?.[1];
    assert.ok(input);
    return JSON.parse(Buffer.from(input, "base64").toString());
}

function fixture() {
    const files = new Map<string, string>();
    const state = { home: path, sid, id: crypto.randomUUID(), deny: "", commands: 0 };
    function controller(route = localHostId) {
        const desktop = createDesktopConnection({
            bootstrap: () => ({ catalogHostIds: [route] }),
            async sidebar() {
                return state.home;
            },
            async send() {
                assert.fail("unexpected host request");
            },
        });
        desktop.knownHosts();
        const connection = desktop.capture(route);
        desktop.taskFiles.write = async (_, name, value) => files.set(name, value);
        desktop.taskFiles.read = async (_, name) => {
            if (name.endsWith("\\identity")) return state.id;
            const data = files.get(name);
            assert.ok(data);
            return data;
        };
        desktop.taskFiles.remove = async (_, name) => files.delete(name);
        desktop.taskCommand = async (_, cwd, command, options) => {
            state.commands++;
            const action = parseRequest(command);
            assert.equal(action.cwd, cwd);
            assert.equal(options?.readOnly, action.mode === "inspect");
            if (state.deny === action.mode) return { exitCode: 1 };
            if (state.deny === "receipt") return { exitCode: 0 };
            if (action.draft) {
                const from = `${cwd}\\${action.draft}`;
                const to = `${cwd}\\${action.name}`;
                const data = files.get(from);
                assert.ok(data && action.digest === (await sha256Hex(data)));
                if (files.has(to)) return { exitCode: 74 };
                files.set(to, data);
                files.delete(from);
            }
            return { exitCode: 0, stdout: `${action.nonce}:${state.id}:${state.sid}\r\n` };
        };
        const store = createHostStore(desktop, (value: string) => value);
        return { store, desktop, open: () => store.open(connection, scope, account) };
    }
    return { state, files, controller };
}

test("unverified ACL, command receipt, native read/write probe and remote paths cannot open a Windows ledger", async () => {
    for (const deny of ["open", "inspect", "receipt", "probe"]) {
        const { state, files, controller } = fixture();
        state.deny = deny;
        await assert.rejects(controller().open(), { message: authorityIssue.windowsVerify });
        assert.equal(files.size, 0);
    }
    const { state, controller } = fixture();
    const ssh = hostId("remote-ssh:fixture");
    assert.ok(ssh);
    await assert.rejects(controller(ssh).open(), { message: authorityIssue.windowsDisk });
    state.home = "\\\\server\\share\\.codex";
    await assert.rejects(controller().open(), { message: authorityIssue.windowsDisk });
    assert.equal(state.commands, 0);
});

test("Windows protocol requires an exclusive winner and stable home, ledger and owner on each publish", async () => {
    const { state, files, controller } = fixture();
    const writers = [controller(), controller()];
    const writes = await Promise.all(
        writers.map(async ({ store, open }) => {
            const target = await open();
            return (index: number) => store.revision(target, session, 1, `private-note-${index}`);
        }),
    );
    const results = await Promise.allSettled(writes.map((write, index) => write(index)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
        results.filter((r) => r.status === "rejected" && isTaskConflict(r.reason)).length,
        1,
    );
    const write = writes[0];
    assert.ok(write);
    const saved = [...files];
    assert.equal(saved.length, 1);
    for (const field of ["home", "id", "sid"] as const) {
        const before = state[field];
        Object.assign(state, { [field]: field === "id" ? crypto.randomUUID() : `${before}1` });
        await assert.rejects(write(2), isTaskConflict);
        Object.assign(state, { [field]: before });
    }
    assert.deepEqual([...files], saved);
});

test("a changed execution home during staging retires the Windows commit before dispatch", async () => {
    const { controller, state, files } = fixture();
    const { store, desktop, open } = controller();
    const target = await open();
    const stage = desktop.taskFiles.write;
    desktop.taskFiles.write = async (...args) => {
        await stage(...args);
        state.home = "C:\\replacement\\.codex";
    };
    await assert.rejects(store.revision(target, session, 1, "private-note"), isTaskConflict);
    assert.ok(![...files.keys()].some((path) => path.endsWith(".json")));
});

test("a lost Windows receipt does not replay a write or acknowledge an unobserved revision", async () => {
    const { controller, files } = fixture();
    const { store, desktop, open } = controller();
    const target = await open();
    const execute = desktop.taskCommand;
    let writes = 0;
    desktop.taskCommand = async (...args) => {
        const reply = await execute(...args);
        if (parseRequest(args[2]).mode === "publish") {
            writes++;
            throw new Error("lost receipt");
        }
        return reply;
    };
    await assert.rejects(store.revision(target, session, 1, "private-note"), /lost receipt/);
    assert.equal(writes, 1);
    assert.equal(files.size, 1);
    assert.equal(await store.revision(target, session, 1), "private-note");
});
