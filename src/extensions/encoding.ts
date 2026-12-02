export const base64Bytes = (value: string) =>
    Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));

export async function sha256Hex(value: string | Uint8Array<ArrayBuffer>): Promise<string> {
    const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
