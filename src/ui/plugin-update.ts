import { computed, shallowReactive, shallowRef } from "vue";
import { readText } from "../i18n/core.js";
import { diagnosticText, displayDiagnostic } from "../i18n/diagnostics.js";
import { updateText } from "../i18n/plugin-update.js";
import type { UpdateStatus } from "../installer/release/store";

type UpdateReply = Omit<UpdateStatus, "phase" | "failedStage"> & {
    busy?: boolean;
    phase?: string;
    failedStage?: string;
};

function describeUpdate(result: UpdateReply): string {
    const { phase, version, runningVersion, error, failedStage } = result;
    const target = version || updateText("candidate");
    const running = (status: string) =>
        runningVersion ? updateText("running", { status, version: runningVersion }) : status;
    const explain = (status: string) =>
        error ? updateText("reason", { status, reason: displayDiagnostic(error) }) : status;
    switch (phase) {
        case "fetching":
        case "verifying":
        case "installing":
        case "reloading":
        case "active":
            return updateText(phase, { target });
        case "up_to_date":
            return version ? updateText("latest", { version }) : updateText("current");
        case "awaiting_desktop_reload":
            return explain(running(updateText("reload", { target })));
        case "reopen_board":
            return running(updateText("reopen", { target }));
        case "failed":
            if (failedStage === "installing")
                return explain(running(updateText("installFailed", { target })));
            if (failedStage === "reloading")
                return explain(running(updateText("reloadFailed", { target })));
            return explain(updateText("failed"));
        default:
            return result.busy ? updateText("busy") : "";
    }
}

export function createPluginUpdate(
    request: (path: "/api/plugin-update", body?: object) => Promise<unknown>,
) {
    let reading = false;
    let starting = false;
    let generation = 0;
    const feedback = shallowRef<() => string>();
    const message = computed(() => feedback.value?.() ?? "");
    const view = shallowReactive({
        available: undefined as boolean | undefined,
        busy: false,
        get message() {
            return message.value;
        },
    });

    function showReadError(error: unknown, requested: number, start: boolean) {
        if (requested !== generation || !(view.available || start)) return;
        const detail = diagnosticText(error);
        feedback.value = () => updateText("readFailed", { reason: readText(detail) });
        view.busy = false;
    }

    async function read(start = false) {
        if (starting || view.available === false || (!start && reading)) return;
        if (start) {
            starting = true;
            generation++;
            view.busy = true;
        } else reading = true;
        const requested = generation;
        try {
            const result = (await request(
                "/api/plugin-update",
                start ? {} : undefined,
            )) as UpdateReply;
            if (requested !== generation) return;
            view.available = result.available;
            view.busy = result.busy === true;
            feedback.value = () => describeUpdate(result);
        } catch (error) {
            showReadError(error, requested, start);
        } finally {
            if (start) starting = false;
            else reading = false;
        }
    }

    void read();
    let timer: number | undefined = window.setInterval(read, 2000);
    return {
        view,
        start: () => read(true),
        setVisible(visible: boolean) {
            if (visible === (timer !== undefined)) return;
            window.clearInterval(timer);
            timer = visible ? window.setInterval(read, 2000) : undefined;
            if (visible) void read();
        },
        dispose() {
            window.clearInterval(timer);
            generation++;
        },
    };
}
