import { errorText } from "../error-text.js";
import { object } from "../object.js";

export function isCloudRateLimited(error: unknown): boolean {
    const details = object<"status" | "message">(error);
    const message = typeof details?.message === "string" ? details.message : errorText(error);
    return details?.status === 429 || /\b429\b|too many requests|rate limit/i.test(message);
}
