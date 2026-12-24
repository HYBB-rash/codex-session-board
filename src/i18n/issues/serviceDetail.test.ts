import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../core.js";
import { serviceDetailWire } from "../wire/serviceDetail.js";
import { serviceHistoryIssue } from "../wire/serviceHistory.js";
import { serviceDetail } from "./serviceDetail.js";
import { serviceHistoryDiagnostics } from "./serviceHistory.js";

test("session wire details preserve unknown diagnoses, section names, historical limits and counts", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const known = new Map(serviceHistoryDiagnostics);
    const display = (source: string) =>
        serviceDetail(source, (reason) => known.get(reason)?.() ?? reason) ?? source;
    const one = serviceDetailWire.pages(1);
    const many = serviceDetailWire.history(1500);
    const wait = serviceDetailWire.wait(serviceHistoryIssue.noInput);
    const archived = serviceDetailWire.archive(serviceHistoryIssue.approval);
    const named = serviceDetailWire.restored("自定义 甲", "external: 用户");
    setLocale("zh-CN");
    for (const source of [one, wait, archived, named]) assert.equal(display(source), source);
    setLocale("en-US");
    assert.match(display(one), /1 page\.$/);
    assert.match(display(many), /1,500 sessions/);
    assert.match(display(wait), /Check again/);
    assert.match(display(archived), /Waiting for approval/);
    assert.ok(display(serviceDetailWire.restored("甲。乙", "external message")).includes("甲。乙"));
    assert.equal(display(named), "Session restored to 自定义 甲. external: 用户");
    for (const raw of [
        "会话列表达到分页上限（0 页）",
        "03 个会话的历史暂不可读",
        serviceDetailWire.wait("external error"),
    ])
        assert.equal(display(raw), raw);
});
