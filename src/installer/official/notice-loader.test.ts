import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import type { CdpConnection } from "./attach.js";
import {
    installSessionNotices,
    noticeCondition,
    noticeFactories,
    prepareSessionNotices,
} from "./notice-loader.js";
import { macNoticeRenderers, patchAnchors } from "./session-notices.js";

function chunk(factories: string) {
    return `export const __webpack_modules__={${factories}};\n//# sourceMappingURL=test.js.map`;
}

const before = chunk("notice(){return 0}");
const after = chunk("notice(){return 2}");
const patches = noticeFactories([[before, after]]);

test("Mac session notices patch only the exact lazy factory and never intercept native submission", () => {
    const result = runInNewContext(`(() => {
        let i = {};
        const u = {m:i};
        const window = {};
        const pause = ${noticeCondition(patches, "fixture")};
        u.m.notice = {notice(){return -1}}.notice;
        const unknown = i.notice();
        u.m.notice = {notice(){return 0}}.notice;
        const send = () => 3;
        u.m.composer = send;
        return [pause, unknown, i.notice(), i.composer === send, Object.keys(window).join(), window.__officialSessionNotices];
    })()`);
    assert.deepEqual(Array.from(result), [
        false,
        -1,
        2,
        true,
        "__officialSessionNotices",
        "fixture",
    ]);
});

test("unknown renderer, duplicate factory or ambiguous anchor cannot install a notice patch", (context) => {
    const app = mkdtempSync(join(tmpdir(), "official-mac-"));
    context.after(() => rmSync(app, { recursive: true, force: true }));
    assert.equal(prepareSessionNotices(app), undefined);
    const resources = join(app, "Contents", "Resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "webview.asar"), "unknown renderer");
    assert.equal(prepareSessionNotices(app), undefined);
    assert.throws(
        () =>
            noticeFactories([
                [before, after],
                [before, after],
            ]),
        { issue: "count" },
    );
    assert.throws(() => noticeFactories([[before, before]]), { issue: "unchanged" });
    assert.throws(() => noticeFactories([[before, chunk("other(){}")]]), {
        issue: "noticeFactory",
    });
    assert.throws(() => patchAnchors("x+x", ["x", "y"]), { issue: "anchor" });
    for (const [, transform] of macNoticeRenderers.flatMap(({ entries }) => entries))
        assert.throws(() => transform(Buffer.from("other")), { issue: "anchor" });
});

function noticeWindow() {
    const calls: string[] = [];
    let condition = "";
    const window = {} as { __officialSessionNotices?: string };
    const connection: CdpConnection = {
        async call(method, params) {
            calls.push(method);
            if (method === "Runtime.evaluate") {
                const { expression } = params as { expression: string };
                const value = expression.includes("querySelectorAll")
                    ? false
                    : window.__officialSessionNotices;
                return { result: { result: { value } } };
            }
            if (method === "Debugger.setBreakpointByUrl")
                condition = (params as { condition: string }).condition;
            if (method === "Page.reload") runInNewContext(condition, { window, u: {}, i: {} });
            return {};
        },
        onEvent: () => () => {},
        close: () => {},
    };
    return { calls, connection, window };
}

test("notice installation reloads once and releases the debugger on failure", async () => {
    const { calls, connection, window } = noticeWindow();
    const plan = {
        rendererHash: macNoticeRenderers[0].rendererHash,
        url: "app://-/fixture",
        lineNumber: 0,
        columnNumber: 0,
        patches,
    };
    await installSessionNotices(connection, plan);
    await installSessionNotices(connection, plan);
    assert.equal(calls.filter((method) => method === "Page.reload").length, 1);
    assert.equal(calls.filter((method) => method === "Debugger.disable").length, 1);
    assert.ok(window.__officialSessionNotices?.startsWith(`${plan.rendererHash}:`));
    await installSessionNotices(connection, {
        ...plan,
        rendererHash: macNoticeRenderers[1].rendererHash,
    });
    assert.ok(
        window.__officialSessionNotices?.startsWith(`${macNoticeRenderers[1].rendererHash}:`),
    );
    assert.equal(calls.filter((method) => method === "Page.reload").length, 2);
    delete window.__officialSessionNotices;
    const original = connection.call;
    connection.call = (method, params) =>
        method === "Page.reload"
            ? Promise.reject(new Error("cancelled"))
            : original(method, params);
    await assert.rejects(installSessionNotices(connection, plan), /cancelled/);
    assert.equal(calls.at(-1), "Debugger.disable");
    assert.equal(calls.filter((method) => method === "Debugger.disable").length, 3);
});

test("attaching session notices leaves an active native draft in place", async () => {
    const calls: string[] = [];
    const connection: CdpConnection = {
        async call(method, params) {
            calls.push(method);
            const expression = (params as { expression: string }).expression;
            return {
                result: {
                    result: {
                        value: expression.includes("querySelectorAll")
                            ? runInNewContext(expression, {
                                  document: {
                                      querySelectorAll: () => [
                                          {
                                              isContentEditable: true,
                                              textContent: "retain native input",
                                          },
                                      ],
                                  },
                              })
                            : undefined,
                    },
                },
            };
        },
        onEvent: () => () => {},
        close: () => {},
    };
    await installSessionNotices(connection, {
        rendererHash: macNoticeRenderers[1].rendererHash,
        url: "app://-/fixture",
        lineNumber: 0,
        columnNumber: 0,
        patches,
    });
    assert.deepEqual(calls, ["Runtime.evaluate", "Runtime.evaluate"]);
});

test("an overlapping Mac notice module can have distinct exact variants in the two chunks", () => {
    const variants = noticeFactories([
        [
            chunk("resume(){return 1},notice(){return 0}"),
            chunk("resume(){return 3},notice(){return 2}"),
        ],
        [chunk("resume(){return 2}"), chunk("resume(){return 4}")],
    ]);
    const result = runInNewContext(`(() => {
        let i = {};
        const u = {m:i};
        const window = {};
        ${noticeCondition(variants, "fixture")};
        u.m.resume = {resume(){return 1}}.resume;
        const first=i.resume();
        u.m.resume = {resume(){return 2}}.resume;
        const second=i.resume();
        u.m.resume = {resume(){return 9}}.resume;
        return [first,second,i.resume()];
    })()`);
    assert.deepEqual(Array.from(result), [3, 4, 9]);
    assert.throws(
        () =>
            noticeFactories([
                [before, after],
                [before, chunk("notice(){return 3}")],
            ]),
        { issue: "conflict" },
    );
});

test("Mac resume notices keep each renderer bound to the originating host and thread", () => {
    const anchors = [
        "U&&(ey.current?.close(),ey.current=null,ec(e)),E||false",
        "U&&(ey.current?.close(),ey.current=null,ec(e)),F||false",
    ];
    for (const [index, { entries }] of macNoticeRenderers.entries()) {
        const transform = entries[1]?.[1];
        const anchor = anchors[index];
        assert.ok(transform && anchor);
        const other = anchors[1 - index];
        assert.ok(other);
        assert.throws(() => transform(Buffer.from(other)), { issue: "anchor" });
        const patched = transform(Buffer.from(anchor)).toString();
        const notices: string[] = [];
        const observe = (conflict: boolean) =>
            runInNewContext(
                `(() => {
            const e="thread", r="host", U=${conflict}, E=true, F=true, ey={};
            const events=[];
            const ec=id=>events.push(id);
            ${patched};
            return events;
        })()`,
                {
                    CustomEvent,
                    document: {
                        dispatchEvent: (event: CustomEvent) => {
                            assert.equal(event.type, "codex-enhancer:session-writer-conflict");
                            notices.push(JSON.stringify(event.detail));
                            return true;
                        },
                    },
                },
            );
        assert.deepEqual(Array.from(observe(false)), []);
        assert.deepEqual(notices, []);
        assert.deepEqual(Array.from(observe(true)), ["thread"]);
        assert.deepEqual(notices, [JSON.stringify({ threadId: "thread", hostId: "host" })]);
    }
});
