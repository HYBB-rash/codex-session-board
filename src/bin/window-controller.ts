import { once } from "node:events";
import { startupIssue } from "../i18n/command/startup.js";
import {
    exclusiveControl,
    requireIsolatedState,
    requireTrustedDevice,
} from "../installer/official/control.js";
import { launchOfficial, readLaunch } from "../installer/official/launch.js";
import { safeFault } from "../installer/official/proof.js";
import { boardTrace, childTrace } from "../installer/official/trace.js";
import { windowStateDir } from "../installer/paths.js";

export async function officialHost() {
    if (process.platform === "darwin")
        return (await import("../installer/official/mac-host.js")).locateMac();
    if (process.platform === "win32")
        return (await import("../installer/official/windows.js")).locateWindows();
    if (process.platform !== "linux" || process.arch !== "x64") throw startupIssue("platform");
    const { linuxBuild, linuxDataDir } = await import("../installer/official/linux-host.js");
    const { officialApp, officialBinary } = await import("../installer/official-rpm.js");
    return {
        appDir: officialApp,
        binary: officialBinary,
        build: linuxBuild(),
        dataDir: linuxDataDir(),
    };
}

export const officialBoard = () => import("../installer/official/board.js");
export async function startOfficialWindow(preferLocalDaemon = false) {
    const trace = boardTrace("launcher");
    let phase = "launch-preflight";
    trace.event(phase);
    try {
        requireTrustedDevice();
        return await exclusiveControl("start", async () => {
            requireIsolatedState(windowStateDir);
            const previous = readLaunch();
            phase = "host-launch";
            trace.event(phase);
            const launch = await launchOfficial({ preferLocalDaemon });
            phase = "controller-start";
            const { startOfficialBoard } = await officialBoard();
            const service = await startOfficialBoard(launch.pid, trace);
            if (
                process.platform === "linux" &&
                previous?.pid === launch.pid &&
                previous.created === launch.created
            ) {
                await (await import("../installer/official/linux-launch.js")).focusLinux(
                    launch.pid,
                );
            }
            return { launch, service };
        });
    } catch (error) {
        trace.event("launch-failed", { phase, error: safeFault(error) });
        throw error;
    }
}

export async function serveFromLauncher(rest: readonly string[]) {
    const trace = childTrace();
    let phase = "ipc";
    trace.event("child-entry");
    const disconnected = () => trace.stop("parent-disconnected", { phase });
    try {
        if (rest.length || !process.connected || !process.send) throw startupIssue("controller");
        process.once("disconnect", disconnected);
        phase = "trust";
        requireTrustedDevice();
        phase = "handoff-wait";
        trace.event(phase);
        const [expected] = await once(process, "message", { signal: AbortSignal.timeout(5000) });
        phase = "handoff-receipt";
        if (!process.connected) disconnected();
        if (
            typeof expected !== "string" ||
            !process.connected ||
            expected !== JSON.stringify(readLaunch())
        ) {
            trace.stop("launch-receipt", { phase });
            throw startupIssue("expired");
        }
        trace.event("handoff-received");
        phase = "controller-lock";
        return await exclusiveControl("controller", async () => {
            phase = "controller-load";
            const board = await officialBoard();
            process.removeListener("disconnect", disconnected);
            phase = "controller";
            await board.serveOfficialBoard(expected, trace);
        });
    } catch (error) {
        if (phase !== "controller") {
            trace.stop("handoff-failed", { phase, error: safeFault(error) });
            trace.failure(phase, error);
        }
        throw error;
    } finally {
        process.removeListener("disconnect", disconnected);
    }
}
