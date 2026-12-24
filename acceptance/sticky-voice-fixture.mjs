export async function desktopDictation({ update }) {
    window.inputs ??= [];
    update((input) => {
        const pending = Promise.withResolvers();
        window.inputs.push({ ...input, ...pending });
        if (!window.holdStart) input.recording(() => input.stopping());
        return pending.promise;
    });
}
