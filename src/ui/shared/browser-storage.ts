export function tryBrowserStorage<Result>(access: () => Result): Result | undefined {
    try {
        return access();
    } catch {
        return undefined;
    }
}
