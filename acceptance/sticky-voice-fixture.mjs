export async function desktopDictation({ accountScope, signal, update }) {
    window.inputs ??= [];
    window.probes ??= [];
    function allow() {
        update((input) => {
            const pending = Promise.withResolvers();
            window.inputs.push({ ...input, ...pending });
            if (!window.holdStart) input.recording(() => input.stopping());
            return pending.promise;
        });
    }
    window.probes.push({ accountScope, signal, allow, revoke: () => update(undefined) });
    allow();
}
