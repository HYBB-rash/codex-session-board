export function jsonRequest(body?: object, headers?: Record<string, string>): RequestInit {
    const options = { redirect: "error", ...(headers && { headers }) } as const;
    if (body === undefined) return options;
    return {
        ...options,
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    };
}
