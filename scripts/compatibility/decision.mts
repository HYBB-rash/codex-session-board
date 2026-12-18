import assert from "node:assert/strict";

export const outcomes = {
    compatible: "无需更新",
    upgrade: "请升级到已有发行版",
    limited: "仅限已验证范围",
    pending: "候选待人工审批",
    blocked: "已阻塞",
} as const;

export type Outcome = keyof typeof outcomes;
type Admission = { status: "admitted" | "launcher-blocked" | "not-installed" };
type Support = "supported" | "launcher-blocked" | "regression" | "not-installed" | "unknown";
interface Evidence {
    historical?: boolean;
    controller?: string;
    preparation?: { tree: string };
    mainAtStart?: string | null;
    access?: { candidate: Admission; installed: Admission };
    published?: Admission;
    windows?: Record<string, { status: string }>;
    selection?: { entry?: string };
    steps: { name: string; status: string }[];
}

function support(admission?: Admission, window?: { status: string }): Support {
    if (admission?.status === "not-installed") return "not-installed";
    if (admission?.status === "launcher-blocked") return "launcher-blocked";
    if (admission?.status !== "admitted") return "unknown";
    if (window?.status === "pass") return "supported";
    return ["mode-regression", "menu-regression", "menu-commands-regression"].includes(
        window?.status ?? "",
    )
        ? "regression"
        : "unknown";
}

function evidence(record: Evidence) {
    const passed = (name: string) =>
        record.steps.some((s) => s.name === name && s.status === "pass");
    const source = support(record.access?.candidate, record.windows?.["before-candidate"]);
    const published = support(record.published, record.windows?.["published-candidate"]);
    const selected = support(record.access?.installed, record.windows?.["selected-candidate"]);
    const desktop = record.selection?.entry && passed("desktop-handoff") ? "verified" : "unknown";
    return {
        official: passed("rpm-verification") ? "verified" : "unknown",
        isolation: passed("build-digests") ? "verified" : "unknown",
        source,
        published,
        selected,
        desktop,
    };
}

function failure(value: Support) {
    return value === "launcher-blocked" || value === "regression";
}

function developmentOnly(record: Evidence) {
    return Boolean(record.mainAtStart && record.mainAtStart !== record.controller);
}

function action(facts: ReturnType<typeof evidence>, historical?: boolean) {
    const { source, published, selected, desktop } = facts;
    if (historical) return "replay";
    if (published === "supported") {
        if (failure(selected)) return "upgrade";
        if (source !== "supported") return "inspect-source";
        if (selected === "supported" && desktop === "verified") return "complete";
        return "release-only";
    }
    if (failure(source)) return "repair";
    if (source === "supported" && failure(published)) return "prepare";
    return "verify-publication";
}

export function plan(record: Evidence) {
    const facts = evidence(record);
    assert.equal(facts.official, "verified");
    assert.equal(facts.isolation, "verified");
    assert.notEqual(facts.source, "unknown");
    assert.notEqual(facts.selected, "unknown");
    if (record.published) assert.notEqual(facts.published, "unknown");
    if (record.historical && failure(facts.source)) return "repair";
    const next = action(facts, record.historical);
    if (next === "repair" || next === "upgrade" || next === "prepare") return next;
    return next === "complete" && !developmentOnly(record) ? "compatible" : "limited";
}

function update({ selected, desktop }: ReturnType<typeof evidence>) {
    if (selected === "not-installed") return "not-installed";
    if (failure(selected)) return "required";
    if (selected === "supported" && desktop === "verified") return "not-required";
    return "unknown";
}

export function decision(record: Evidence, status: Outcome) {
    const facts = evidence(record);
    const access = status === "blocked" ? "unknown" : update(facts);
    const release = facts.published === "supported" ? "not-required" : "unknown";
    const publish = failure(facts.published) ? "required" : release;
    const development = developmentOnly(record);
    const reviewEligible = status === "pending" && record.historical === false && !development;
    const active =
        status === "blocked" ? "diagnose" : action(facts, record.historical || development);
    return {
        ...facts,
        scope: record.historical ? "historical" : development ? "development" : "checked-source",
        maintenance: reviewEligible ? "review-candidate" : active,
        localUpdate: access,
        publication: status === "blocked" || record.historical ? "unknown" : publish,
        proposal:
            status === "pending" ? (record.preparation ? "unchanged-source" : "repair") : null,
        reviewEligible,
    };
}

export function conclusion(status: Outcome, eligible: boolean) {
    if (status === "pending" && !eligible) return "仅供工程复核，不可批准";
    return outcomes[status];
}

export function exitCode(status: Outcome, eligible: boolean) {
    if (status === "blocked") return 2;
    return status === "compatible" || (status === "pending" && eligible) ? 0 : 3;
}
