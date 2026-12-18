import type { FedoraProfile } from "./fedora-profiles.js";

type Binding = Pick<FedoraProfile, "renderer" | "rendererSha256">;
type Declaration = Binding & Pick<FedoraProfile, "version">;

export const fedoraBase = {
    "26.1209.21633": {
        rpc: "host",
        renderer: "/assets/348410.f9b642d3b6.js",
        rendererSha256: "5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323",
    },
    "26.1209.22210": {
        rpc: "host",
        renderer: "/assets/348410.4632351aa0.js",
        rendererSha256: "1ef627ecd7080bb367bc83edd5d874430c508c4d20b1983a599d4dff6b7e3723",
    },
    "26.1209.32027": {
        rpc: "host",
        renderer: "/assets/348410.676ed1a9f4.js",
        rendererSha256: "9868f2c193e3b8ee5dbf8361bead004c73f531cce24c3963d19b44f330c36a3e",
    },
    "26.1212.21740": {
        rpc: "scoped-client",
        renderer: "/assets/348410.db75a7f5a0.js",
        rendererSha256: "27f2d7331f8e1b4a3200ed62f692352cfc4199660fce2bc9f6e348a41d55a33a",
    },
} as const satisfies Record<string, Binding & { rpc: "host" | "scoped-client" }>;

function agrees(entry: Binding, other: Binding) {
    return (entry.renderer === other.renderer) === (entry.rendererSha256 === other.rendererSha256);
}

export function consistentRenderer(entry: Declaration, rows: readonly Declaration[]) {
    return (
        /^[a-f0-9]{64}$/.test(entry.rendererSha256) &&
        /^\/assets\/[\w$-]+(?:\.[\w$-]+)*\.js$/.test(entry.renderer) &&
        !Object.hasOwn(fedoraBase, entry.version) &&
        Object.values(fedoraBase).every((base) => agrees(entry, base)) &&
        rows.filter((other) => other.version === entry.version).length === 1 &&
        rows.every((other) => agrees(entry, other))
    );
}
