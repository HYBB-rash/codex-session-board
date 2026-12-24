import { desktopAdapterIssue } from "../../i18n/wire/desktopAdapter.js";

const driveRoot = /^[a-z]:[\\/]/i;
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function windowsPart(part: string) {
    return (
        !!part &&
        !/[<>:"|?*]|[. ]$/.test(part) &&
        !device.test(part) &&
        !Array.from(part).some((char) => char.charCodeAt(0) < 32)
    );
}

export function hostPath(value: unknown): string | undefined {
    if (typeof value !== "string" || value.includes("\0")) return;
    if (value.startsWith("/") && !value.startsWith("//")) {
        if (value.split("/").some((part) => part === ".." || part === ".")) return;
        return value.replace(/\/+$/, "") || "/";
    }
    const path = value.replaceAll("/", "\\");
    const unc = path.startsWith("\\\\");
    if (!unc && !driveRoot.test(value)) return;
    const start = unc ? 2 : 3;
    const rest = path.slice(start).replace(/\\+$/, "");
    const parts = rest ? rest.split("\\") : [];
    if ((unc && parts.length < 2) || !parts.every(windowsPart)) return;
    return path.slice(0, start) + rest;
}

export function dataHomePath(value: unknown): string | undefined {
    const path = hostPath(value);
    if (!path || path === "/" || (driveRoot.test(path) && path.length === 3)) return;
    return path;
}

export function ledgerPath(directory: string, name: string) {
    if (!/^[\w.-]+$/.test(name) || name === "." || name === "..")
        throw new Error(desktopAdapterIssue.ledger);
    return directory + (directory.startsWith("/") ? "/" : "\\") + name;
}
