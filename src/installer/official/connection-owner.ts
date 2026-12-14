export interface LoopbackPeer {
    pid: number;
    local: number;
    remote: number;
}

export function ownsLoopbackConnection(
    peers: readonly LoopbackPeer[],
    serverPid: number,
    port: number,
    clientPort?: number,
): boolean {
    const clients = peers.filter((peer) => peer.remote === port && peer.pid === process.pid);
    if (
        !clients.length ||
        (clientPort !== undefined && !clients.some(({ local }) => local === clientPort))
    )
        return false;
    return clients.every(({ local }) => {
        const replies = peers.filter((peer) => peer.local === port && peer.remote === local);
        return replies.length === 1 && replies[0]?.pid === serverPid;
    });
}
