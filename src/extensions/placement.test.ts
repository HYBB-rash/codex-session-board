import assert from "node:assert/strict";
import { test } from "node:test";
import {
    type HostId,
    type HostSectionId,
    type LogicalSectionId,
    localHostId,
    type SidebarContext,
} from "./desktop/connection.js";
import { sectionBindings, sectionFor } from "./placement.js";
import { readSettings } from "./settings.js";

test("section preflight only accepts unique replicas on the queried host", () => {
    function section(
        name: string,
        local?: string,
        remote?: string,
    ): SidebarContext["sections"][number] {
        return {
            id: name as LogicalSectionId,
            name,
            hostSectionIds: {
                ...(local ? { local: local as HostSectionId } : {}),
                ...(remote ? { "remote-test": remote as HostSectionId } : {}),
            },
            itemKeys: [],
        };
    }
    const context: SidebarContext = {
        accountId: "account",
        userId: "user",
        sections: [
            section("进行中", "local-duplicate", "remote-active"),
            section("待审阅", "local-duplicate", "remote-review"),
            section("已阻塞", "local-blocked", "remote-blocked"),
            section("已阻塞"),
            section("待归档", undefined, "remote-archive"),
            section("待判断", "local-unknown"),
            section("待处理", "local-deferred", "remote-review"),
        ],
    };
    const localDeferred = { state: "deferred", label: "待处理", sectionId: "local-deferred" };
    assert.deepEqual(sectionBindings(context, localHostId, "four"), [localDeferred]);
    assert.deepEqual(sectionBindings(context, localHostId, readSettings({ mode: "five" }).mode), [
        localDeferred,
    ]);
    assert.deepEqual(sectionBindings(context, "remote-test" as HostId, "four"), [
        { state: "in_progress", label: "进行中", sectionId: "remote-active" },
        { state: "review", label: "待审阅", sectionId: "remote-review" },
    ]);
    assert.equal(sectionFor(context, "deferred", "remote-test" as HostId), null);
    assert.equal(sectionFor(context, "deferred", "new-host" as HostId), "待处理");
    context.sections.push(section("待处理", "other-deferred"));
    assert.deepEqual(sectionBindings(context, localHostId, "four"), []);
});

test("legacy configuration never publishes another active state model", async () => {
    const { readSettings } = await import("./settings.js");
    const { visibleStates } = await import("./placement.js");
    for (const mode of ["five", "legacy", "four", undefined]) {
        const settings = readSettings({ mode: mode ?? "four", taskSidebar: true });
        assert.deepEqual(Object.keys(visibleStates(settings.mode)).sort(), [
            "blocked",
            "deferred",
            "in_progress",
            "review",
        ]);
        assert.equal(Object.hasOwn(settings, "taskSidebar"), false);
    }
});

test("display translations never become state IDs or claim similarly named custom sections", async () => {
    const { activePlacement, presentState, visibleStates } = await import("./placement.js");
    const { setLocale } = await import("../i18n/core.js");
    const { stateName } = await import("../i18n/common.js");
    const context: SidebarContext = {
        accountId: "account",
        userId: "user",
        sections: ["待审阅", "To review", "待归档"].map((name) => ({
            id: name as LogicalSectionId,
            name,
            itemKeys: [],
        })),
    };
    for (const locale of ["en-US", "zh-CN", "en-US"] as const) {
        setLocale(locale);
        assert.equal(activePlacement(stateName("review")), null);
        assert.equal(visibleStates("four").review, "待审阅");
        assert.equal(sectionFor(context, "review"), "待审阅");
        assert.deepEqual(
            context.sections.map(({ id }) =>
                presentState(
                    context,
                    {
                        sectionId: id,
                        version: "1",
                        managed: false,
                    },
                    "four",
                ),
            ),
            ["review", null, "review"],
        );
    }
});
