import assert from "node:assert/strict";
import { interactions } from "./languages.mjs";

function review(record, access) {
    if (access?.status === "admitted") return "in-source";
    if (access?.status !== "launcher-blocked") return "unknown";
    if (record.status !== "pending") return "not-granted";
    return record.decision.reviewEligible ? "pending" : "experiment-only";
}

export function coverage(record) {
    if (!record.official?.candidate || !record.official.reference) return [];
    function scope(side, rpm, access, inputs) {
        const keys = Object.keys(record.windows ?? {}).filter((name) => name.endsWith(`-${side}`));
        const evidence = keys.map((key) => ({
            key,
            status: record.windows[key].status,
            locale: record.windows[key].locale ?? null,
            localeFixture: record.windows[key].localeFixture ?? null,
            routes: record.windows[key].continuity
                ? interactions(record.windows[key].continuity)
                : [],
        }));
        return {
            side,
            version: rpm.version,
            headerSha256: rpm.headerSha256,
            packageSha256: rpm.rpmSha256 ?? null,
            registration: review(record, access),
            published:
                (side === "candidate" ? record.published : record.distribution?.[side])?.status ??
                "unknown",
            origins: inputs?.origins ?? [],
            evidence,
        };
    }
    const anchor = (side) => {
        const rpm = record.official[side];
        return scope(side, rpm, record.access?.[side], record.anchors?.[rpm.version]);
    };
    return [
        anchor("reference"),
        ...Object.entries(record.variants ?? {}).map(([side, row]) =>
            scope(side, row.rpm, row.access, row),
        ),
        anchor("candidate"),
    ];
}

export function verifyCoverage(record) {
    const rows = coverage(record);
    assert.deepEqual(record.coverage, rows, "wrong candidate coverage");
    if (record.status !== "pending") return;
    for (const row of rows) {
        const phases = record.preparation ? ["before", "installed"] : ["after", "installed"];
        for (const phase of phases) {
            const key = `${phase}-${row.side}`;
            assert.equal(record.windows[key]?.status, "pass", `unverified candidate: ${key}`);
        }
        assert(["in-source", "pending", "experiment-only"].includes(row.registration));
    }
}

const names = {
    "in-source": "源码已登记",
    pending: "待审核登记",
    "experiment-only": "仅实验",
    "not-granted": "未登记",
    unknown: "登记未知",
};

export function describeCoverage(rows) {
    return rows.map(({ version, side, registration, origins, published }) => {
        const previous = origins.map((parent) => parent.sha256?.slice(0, 12) ?? "签名包");
        return `${version} · ${side} · ${names[registration]} · 发行准入 ${published}${previous.length ? ` · 输入 ${previous.join("、")}` : ""}`;
    });
}
