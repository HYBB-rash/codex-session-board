export const cloudReadRateLimitMessage = "App 云端读取限流，稍后自动核对";
export const cloudReadCooldownMs = 60000;

export function createCloudReadCooldown(clock: () => number) {
    let until = 0;
    return {
        paused: () => clock() < until,
        pause() {
            const now = clock();
            if (now < until) return false;
            until = now + cloudReadCooldownMs;
            return true;
        },
    };
}

export type CloudReadCooldown = ReturnType<typeof createCloudReadCooldown>;
