import { writeFileSync } from "node:fs";

function details(error, depth = 0) {
    const message = String(error?.stack ?? error).slice(0, 4096);
    if (depth >= 4 || !error?.cause) return { message };
    return { message, cause: details(error.cause, depth + 1) };
}

export function journal(emit) {
    const failures = [];
    function capture(name, error) {
        if (failures.includes(error)) return;
        failures.push(error);
        emit("failure", { name, order: failures.length, ...details(error) });
    }
    async function finish(name, fn, errors) {
        try {
            await fn();
            emit("cleanup", { name, success: true });
        } catch (error) {
            capture(name, error);
            errors.push(error);
            emit("cleanup", { name, success: false });
        }
    }
    return async (name, action, cleanup = {}, inspect) => {
        const errors = [];
        let result;
        try {
            result = await action();
        } catch (error) {
            capture(name, error);
            errors.push(error);
            if (inspect) await finish(`${name}-evidence`, inspect, errors);
        }
        for (const [step, fn] of Object.entries(cleanup)) await finish(step, fn, errors);
        if (errors.length) throw errors[0];
        return result;
    };
}

export function record(phase, value) {
    writeFileSync(1, `${JSON.stringify({ phase, time: Date.now(), value })}\n`);
}

export const trial = journal(record);
