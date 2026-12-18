import assert from "node:assert/strict";
import { git, sha256 } from "./workspace.mjs";

export function preparation(root, record) {
    const { controller, baseline, published, official } = record;
    assert.equal(controller, baseline);
    assert(!record.repair && !record.historical && record.agentCalls === 0);
    assert.equal(record.windows["before-candidate"].status, "pass");
    assert.match(published.sha256, /^[a-f0-9]{64}$/);
    const tree = git(root, "rev-parse", `${baseline}^{tree}`).toString().trim();
    assert.match(tree, /^[a-f0-9]{40}$/);
    const sourceSha256 = sha256(`unchanged:${tree}`);
    const taskId = sha256(
        JSON.stringify({
            sourceSha256,
            baseline,
            published: published.sha256,
            reference: official.reference.rpmSha256,
            target: official.candidate.headerSha256,
            additional: Object.values(record.variants ?? {}).map((row) => row.rpm.rpmSha256),
            anchors: Object.keys(record.anchors ?? {}),
        }),
    );
    return { tree, sourceSha256, taskId };
}

export function snapshotArgument(record) {
    if (record.preparation) return `unchanged:${record.preparation.sourceSha256}`;
    return record.repair.patchSha256;
}

export function candidateVersion(record) {
    const id = record.preparation?.sourceSha256 ?? record.repair.patchSha256;
    assert.match(id, /^[a-f0-9]{64}$/);
    return `${record.version}-p1.${id.slice(0, 12)}`;
}
