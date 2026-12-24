export async function desktopDictation() {
    window.inputs ??= [];
    return (input) => {
        const pending = Promise.withResolvers();
        window.inputs.push({ ...input, ...pending });
        input.recording(() => input.stopping());
        return pending.promise;
    };
}
