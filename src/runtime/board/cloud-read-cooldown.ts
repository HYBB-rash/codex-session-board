import { errorText } from "../../error-text.js";
import { cloudIssue } from "../../i18n/wire/cloud.js";

export const cloudReadRateLimitMessage = cloudIssue.rateLimit;
export const cloudReadCooldownMs = 60000;

const sharedPausePrefix = "App cloud read rate limited (429) until ";

export function cloudReadPauseError(until: number) {
    return new Error(`${sharedPausePrefix}${until}`);
}

export function createCloudReadCooldown(clock: () => number) {
    let until = 0;
    function pause(deadline?: number) {
        const now = clock();
        const next = deadline ?? (now < until ? until : now + cloudReadCooldownMs);
        const started = now >= until && now < next;
        until = Math.max(until, next);
        return started;
    }
    return {
        paused: () => clock() < until,
        until: () => until,
        pause,
        pauseAfter(error: unknown) {
            const message = errorText(error);
            const marker = message.lastIndexOf(sharedPausePrefix);
            if (marker < 0) return pause();
            const deadline = Number(message.slice(marker + sharedPausePrefix.length));
            return pause(Number.isSafeInteger(deadline) && deadline > 0 ? deadline : undefined);
        },
    };
}

export type CloudReadCooldown = ReturnType<typeof createCloudReadCooldown>;
