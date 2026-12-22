import assert from "node:assert/strict";
import { writeSync } from "node:fs";
import { frame, installation, live, reply, requests, turn } from "./cloud-obligations.mjs";

const [folder, session, kind, stage] = process.argv.slice(2);
const message = kind === "handoff" ? reply({ trigger_async_ux: true }) : requests.question;
let observed;
function crash() {
    assert.equal(observed.id, session);
    assert.equal(observed.activity.turnId, turn);
    assert.equal(
        kind === "handoff" ? observed.activity.handoff : !!observed.activity.requests,
        true,
    );
    writeSync(1, JSON.stringify({ turn, snapshot: frame([reply()]) }));
    process.kill(process.pid, "SIGKILL");
}
const { window } = installation(
    { after() {} },
    {
        folder,
        session,
        read(command, value) {
            if (command.action !== "observed-blocker") return;
            observed = value;
            if (stage === "before") crash();
        },
    },
);
const view = window();
await view.read(live());
view.present(live(message));
await view.committed();
assert.equal(stage, "after");
crash();
