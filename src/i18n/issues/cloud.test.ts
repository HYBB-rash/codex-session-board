import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../core.js";
import { cloudIssue, cloudRejectedPrefix } from "../wire/cloud.js";
import { cloudDetail, cloudDiagnostics } from "./cloud.js";

test("Work wire reasons stay fixed across language changes and preserve external errors", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const render = new Map(cloudDiagnostics).get(cloudIssue.archiveUndone);
    const reason = "E_409 {reason} $& 拒绝";
    const rejected = cloudRejectedPrefix + reason;
    setLocale("en-US");
    assert.equal(render?.(), "The client undid the archive action.");
    assert.equal(cloudDetail(rejected), `The app rejected this action: ${reason}`);
    setLocale("zh-CN");
    assert.equal(render?.(), "客户端已撤销归档");
    assert.equal(cloudIssue.archiveUndone, "客户端已撤销归档");
    assert.equal(cloudDetail(rejected), rejected);
    assert.equal(cloudDetail(reason), undefined);
});
