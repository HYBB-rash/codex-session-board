export const cloudReadRateLimitMessage = "App 云端读取限流，稍后自动核对";
export const cloudReadCooldownMs = 60000;

export function createCloudReadCooldown(clock: () => number) {
    let until = 0;
    return {
        paused: () => clock() < until,
        until: () => until,
        pause(deadline?: number) {
            const now = clock();
            const next = deadline ?? (now < until ? until : now + cloudReadCooldownMs);
            const started = now >= until && now < next;
            until = Math.max(until, next);
            return started;
        },
    };
}

export type CloudReadCooldown = ReturnType<typeof createCloudReadCooldown>;
