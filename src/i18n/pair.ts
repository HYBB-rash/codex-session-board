export function pairDiagnostics<Key extends string>(
    wire: Record<Key, string>,
    render: (key: Key) => string,
) {
    return (Object.keys(wire) as Key[]).map((key) => [wire[key], () => render(key)] as const);
}
