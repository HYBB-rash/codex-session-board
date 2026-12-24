import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { rpmStoreIssue } from "../../i18n/command/rpmStore.js";
import { IN_PLACE_APP, IN_PLACE_ARCHIVE, IN_PLACE_RECEIPT, IN_PLACE_ROOT } from "../constants.js";
import { isSha256 } from "../file-hash.js";
import { officialPackage } from "../official-rpm.js";
import { allowErrno } from "../system-files.js";
import type { ArchiveProof, ArchiveTransaction } from "./archive.js";
import { assertSystemPath, type FileProof } from "./target.js";

interface OriginalInstallation {
    schema: 1;
    transactionId: string;
    package: string;
    version: string;
    entry: string;
    original: FileProof;
}

export type InPlaceInstallation = OriginalInstallation &
    ({ phase: "preparing" } | ({ phase: "prepared" | "installed" | "removing" } & ArchiveProof));

export function newInstallation(
    details: Omit<OriginalInstallation, "schema" | "transactionId">,
): InPlaceInstallation {
    return { schema: 1, transactionId: randomUUID(), ...details, phase: "preparing" };
}

function isMetadata(value: unknown): value is FileProof {
    if (!value || typeof value !== "object") return false;
    const proof = value as Partial<FileProof>;
    return (
        isSha256(proof.sha256) &&
        Number.isInteger(proof.mode) &&
        proof.uid === 0 &&
        proof.gid === 0 &&
        typeof proof.mtimeNs === "string" &&
        /^\d+$/.test(proof.mtimeNs) &&
        typeof proof.attributes === "string"
    );
}

export function readInPlaceInstallation(): InPlaceInstallation | null {
    const receipt = path.join(IN_PLACE_ROOT, IN_PLACE_RECEIPT);
    if (!allowErrno(() => assertSystemPath(receipt, false), "ENOENT")) return null;
    const value: unknown = JSON.parse(fs.readFileSync(receipt, "utf8"));
    const installation = value as Partial<
        OriginalInstallation & ArchiveProof & { phase: unknown }
    > | null;
    if (
        typeof installation?.package === "string" &&
        installation.package.startsWith("codex-desktop-")
    )
        throw rpmStoreIssue("community");
    if (
        installation?.schema !== 1 ||
        typeof installation.transactionId !== "string" ||
        !/^[a-f0-9-]{36}$/.test(installation.transactionId) ||
        typeof installation.package !== "string" ||
        typeof installation.version !== "string" ||
        installation.package !== officialPackage(installation.version) ||
        !/^[\w.-]+$/.test(installation.version) ||
        typeof installation.entry !== "string" ||
        installation.entry.startsWith("/") ||
        installation.entry.split("/").includes("..") ||
        !isMetadata(installation.original) ||
        !(
            installation.phase === "preparing" ||
            (["prepared", "installed", "removing"].includes(String(installation.phase)) &&
                isMetadata(installation.patched) &&
                (installation.nextPatched === undefined || isMetadata(installation.nextPatched)))
        )
    )
        throw rpmStoreIssue("receipt");
    return installation as InPlaceInstallation;
}

export function inPlaceTransaction(installation: InPlaceInstallation): ArchiveTransaction {
    const archive = path.join(IN_PLACE_APP, IN_PLACE_ARCHIVE);
    return {
        archive,
        staged: path.join(
            path.dirname(archive),
            `.codex-enhancer-${installation.transactionId}.stage`,
        ),
        backup: path.join(IN_PLACE_ROOT, "original.asar"),
        receipt: path.join(IN_PLACE_ROOT, IN_PLACE_RECEIPT),
    };
}
