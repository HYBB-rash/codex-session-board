import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { profilesFile } from "./enrollment.mjs";
import { regular, sha256 } from "./workspace.mjs";

export function invocation(dir, record, options) {
    const entries = Object.entries(options)
        .filter(([key]) => !["state-dir", "retry-blocked"].includes(key))
        .sort(([a], [b]) => a.localeCompare(b));
    const command = sha256(
        JSON.stringify([record.controller, record.baseline, resolve("."), entries]),
    );
    const previous = [];
    const root = dirname(dir);
    for (const id of readdirSync(root).sort()) {
        if (id === basename(dir) || !/^\d+-[A-Za-z0-9]+$/.test(id)) continue;
        const path = join(root, id, "invocation.json");
        if (!existsSync(path)) continue;
        regular(path);
        if (JSON.parse(readFileSync(path, "utf8")).command === command) previous.push(id);
    }
    return { command, previous, retryRequested: options["retry-blocked"] === true };
}

function inputs(record) {
    if (!record.official?.installed || !record.collection || !record.access) return null;
    const rpm = ({ name, headerSha256, payloadSha256, rpmSha256 }) => ({
        name,
        headerSha256,
        payloadSha256,
        rpmSha256,
    });
    return sha256(
        JSON.stringify({
            controller: record.controller,
            baseline: record.baseline,
            main: record.mainAtStart,
            node: record.node,
            nodeSha256: record.nodeSha256,
            reference: rpm(record.official.reference),
            target: rpm(record.official.candidate),
            installed: rpm(record.official.installed),
            variants: Object.values(record.variants ?? {}).map((row) => rpm(row.rpm)),
            anchors: Object.keys(record.anchors ?? {}),
            selection: record.selection,
            publication: record.published?.sha256 ?? null,
        }),
    );
}

function group(name) {
    if (
        /^(before-|selected-|published-|review-set|signed-set|install-rpm-|index-|evidence-|mode-evidence)/.test(
            name,
        )
    )
        return "observations";
    if (
        /^(agent-|diagnose-|claim-|clean-patch-|corroborate-|audit-edits|prepare-source)/.test(name)
    )
        return "adaptation";
    if (/^(verification-|typecheck|after-)/.test(name)) return "regression";
    if (/^(candidate-|compare-tested-runtime)/.test(name)) return "gatesAndPackaging";
    if (/^(extract-archive|isolated-|installed-)/.test(name)) return "installation";
    if (/^(confirm-inputs|audit-evidence|cleanup-|hold-|revoke-|seal-)/.test(name)) return "review";
    return "preparation";
}

export function cost(record) {
    const phases = {};
    for (const { name, durationMs } of record.steps)
        phases[group(name)] = (phases[group(name)] ?? 0) + durationMs;
    const { agentCalls, invocation, repair, decision } = record;
    const usage = agentCalls ? record.steps.findLast((s) => s.usage)?.usage : null;
    const files = repair?.files ?? [];
    return {
        totalMs: record.durationMs,
        phasesMs: phases,
        gatesMs: record.gate?.checksMs ?? null,
        rejectedControls: Object.values(record.negativeChecks ?? {}).flat().length,
        agent: {
            calls: agentCalls,
            automaticRetries: Math.max(0, agentCalls - 1),
            reportedUsage: usage ?? null,
            callsWithoutUsage: agentCalls - Number(Boolean(usage)),
            reusedProposal: repair?.reused ?? null,
        },
        completedWithoutAutomaticRetry: record.status !== "blocked" && agentCalls < 2,
        inputsSha256: inputs(record),
        priorSameCommand: invocation?.previous ?? [],
        explicitRetry: invocation?.retryRequested ?? false,
        inRunInterventions: [],
        modified: {
            adapter: files.filter((path) => path !== profilesFile),
            registration: files.includes(profilesFile),
            acceptance: [],
        },
        publication: decision.publication,
        localUpdate: decision.localUpdate,
        officialEntry: {
            changedByController: false,
            rpmReverified: record.steps.some(
                (s) => s.name === "audit-evidence" && s.status === "pass",
            ),
        },
    };
}
