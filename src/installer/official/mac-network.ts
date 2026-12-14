import { type LoopbackPeer, ownsLoopbackConnection } from "./connection-owner.js";

interface Listener {
    pid: number;
    family: string;
    local: string;
    port: number;
}

interface NetworkSample {
    listeners: Listener[];
    peers: LoopbackPeer[];
}

function listeningPort(family: string, local: string, remote: string) {
    const host = family === "tcp4" ? /^(?:[\d.]+|\*):(\d+)$/ : /^.+\.(\d+)$/;
    const port = Number(host.exec(local)?.[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return remote === (family === "tcp4" ? "*:*" : "*.*") ? port : null;
}

function recordSocket(line: string, pid: number, sample: NetworkSample) {
    const row = /^(tcp[46]) ([^\s,<>]+)<->([^\s,<>]+),([A-Za-z0-9_-]+),$/.exec(line);
    if (!row) return false;
    const [, family, local, remote, state] = row;
    if (!family || !local || !remote) return false;
    if (state === "Listen") {
        const port = listeningPort(family, local, remote);
        if (!port) return false;
        sample.listeners.push({ pid, family, local, port });
        return true;
    }
    if (remote === "*:*" || remote === "*.*") return false;
    if (state !== "Established" || family !== "tcp4") return true;
    const from = /^127\.0\.0\.1:(\d+)$/.exec(local);
    const to = /^127\.0\.0\.1:(\d+)$/.exec(remote);
    if (from && to) sample.peers.push({ pid, local: Number(from[1]), remote: Number(to[1]) });
    return true;
}

export function macNetworkSample(csv: string) {
    const lines = csv.split("\n");
    if (lines.shift() !== ",state," || lines.pop() !== "") return null;
    let owner: number | undefined;
    const sample: NetworkSample = { listeners: [], peers: [] };
    for (const line of lines) {
        const processRow = /^[^,\r\n]+\.(\d+),,$/.exec(line);
        if (processRow) {
            owner = Number(processRow[1]);
            if (!Number.isSafeInteger(owner)) return null;
        } else if (owner === undefined || !recordSocket(line, owner, sample)) return null;
    }
    return sample;
}

export function matchMacNetwork(
    csv: string,
    pid: number,
    port: number,
    connected: boolean,
    clientPort?: number,
) {
    const sample = macNetworkSample(csv);
    if (!sample) return false;
    const rows = sample.listeners.filter((row) => row.port === port);
    if (
        rows.length !== 1 ||
        rows[0]?.pid !== pid ||
        rows[0].family !== "tcp4" ||
        rows[0].local !== `127.0.0.1:${port}`
    )
        return false;
    if (!connected) return true;
    if (!clientPort || clientPort === port) return false;
    const clients = sample.peers.filter(
        (peer) => peer.local === clientPort && peer.remote === port,
    );
    return clients.length === 1 && ownsLoopbackConnection(sample.peers, pid, port, clientPort);
}
