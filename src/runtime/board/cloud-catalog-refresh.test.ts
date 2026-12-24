import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { createCloudCatalogRefresh } from "./cloud-catalog-refresh.js";

const scope = "workspace";
const current = () => {};
const verify = async () => {};
test("a cloud write retires an in-flight observation and its waiting receivers", async () => {
    const refresh = createCloudCatalogRefresh();
    const old = cloudConversation({
        conversation_origin: "tpp",
        id: "00000000-0000-4000-8000-000000000028",
        is_archived: false,
        title: "Before",
    });
    const next = { ...old, title: "After" };
    let finish!: (row: typeof old) => void;
    const pending = new Promise<typeof old>((resolve) => {
        finish = resolve;
    });
    const observe = (read: () => Promise<typeof old>) =>
        refresh.observeDetail(scope, old.id, {}, read, current, verify);
    const first = assert.rejects(
        observe(() => pending),
        { message: cloudIssue.directoryChanged },
    );
    const shared = assert.rejects(
        observe(async () => assert.fail("second window must wait for the first read")),
        { message: cloudIssue.directoryChanged },
    );
    refresh.invalidate(scope);
    assert.deepEqual(await observe(async () => next), next);
    finish(old);
    await Promise.all([first, shared]);
});

test("an observation can dispatch again from a remaining window when its sender closes", async () => {
    const refresh = createCloudCatalogRefresh();
    const row = cloudConversation({
        conversation_origin: "tpp",
        id: "00000000-0000-4000-8000-000000000029",
        is_archived: false,
    });
    let close!: (error: Error) => void;
    const pending = new Promise<typeof row>((_resolve, reject) => {
        close = reject;
    });
    const observe = (read: () => Promise<typeof row>) =>
        refresh.observeDetail(scope, row.id, {}, read, current, verify);
    const first = assert.rejects(
        observe(() => pending),
        /closed/,
    );
    const second = observe(async () => row);
    close(new Error("Window closed"));
    await first;
    assert.deepEqual(await second, row);
});
