import { Fragment, render as renderVue, shallowReactive } from "vue";
import type { BoardSnapshot, BoardWritePorts } from "../controller";
import { type HealthReport, type HealthSources, healthReports } from "./report";

interface HealthPorts extends HealthSources, Pick<BoardWritePorts, "announce" | "load"> {
    selectedHost(): string;
    readState(): { error: string | null; loaded: boolean };
    request(path: "/api/connect" | "/api/refresh", body: object): Promise<unknown>;
}

function hostReadInstructions(host: HealthReport) {
    if (host.canConnect) return "此主机未启用连接。点击下方连接按钮后，再查看读取结果。";
    if (host.key === "service") return "请重新检查。仍未恢复时，可把技术诊断提供给维护者。";
    if (host.attention)
        return "请先确认这台主机的 Codex 是否可用，再点击“重新检查”。仍未恢复时，可把技术诊断提供给维护者。";
    return "需要更新结果时，可点击“重新检查”。";
}

function healthSummary(
    snapshot: BoardSnapshot,
    current: HealthReport | undefined,
    { error, loaded }: ReturnType<HealthPorts["readState"]>,
    ready: boolean | undefined,
    others: number,
) {
    if (snapshot.offline) return snapshot.health.error ?? "看板离线";
    if (error) return `看板连接暂时断开，${loaded ? "显示上次结果" : "尚未读取会话"}`;
    if (current) return `${current.label}${ready ? " · 连接正常" : `：${current.status}`}`;
    if (others) return `有 ${others} 台主机需要处理`;
    return "请选择主机查看读取与连接情况";
}

export function createBoardHealth(
    detail: HTMLDialogElement,
    list: HTMLElement,
    ports: HealthPorts,
) {
    const view = shallowReactive({
        message: "",
        tone: "",
        notice: "",
        reading: true,
        unavailable: "",
        incomplete: false,
    });
    const connecting = new Set<string>();

    async function recheck(
        event: MouseEvent,
        { hostId, recovery }: { hostId?: string; recovery?: HTMLDialogElement | null } = {},
    ) {
        if (hostId && connecting.has(hostId)) return;
        if (hostId) connecting.add(hostId);
        const button = event.currentTarget as HTMLButtonElement;
        button.disabled = true;
        try {
            if (hostId) await ports.request("/api/connect", { hostId });
            else await ports.request("/api/refresh", {});
            await ports.load();
            if (recovery) {
                recovery.close();
                ports.announce("已请求重新检查连接，请查看上方连接状态。");
            }
        } catch (error) {
            ports.announce(error instanceof Error ? error.message : String(error), true);
        } finally {
            if (hostId) connecting.delete(hostId);
            button.disabled = false;
            if (hostId) render();
        }
    }

    function HostRow({ host, prefix }: { host: HealthReport; prefix: string }) {
        const { hostId, key } = host;
        const diagnostics = `diagnostics:${key}`;
        const errorText = host.diagnostics.map(([label, error]) => `${label}：${error}`).join("\n");
        const lastRead = host.lastRead
            ? `上次成功读取：${ports.date(host.lastRead)}`
            : "缓存时间未提供，不能确认资料是否最新。";
        return (
            <details class="health-host" data-key={key}>
                <summary data-focus={key}>{`${host.label}：${prefix}${host.status}`}</summary>
                {!host.unsupported && (
                    <>
                        <p>{host.effects.join("\n")}</p>
                        <p class="reason">{lastRead}</p>
                        <p class="reason">{hostReadInstructions(host)}</p>
                        {host.canConnect && hostId && (
                            <button
                                type="button"
                                data-focus={`connect:${key}`}
                                disabled={connecting.has(hostId)}
                                onClick={(event) => recheck(event, { hostId })}>
                                连接这台主机
                            </button>
                        )}
                        {host.diagnostics.length > 0 && (
                            <details class="diagnostics" data-key={diagnostics}>
                                <summary data-focus={diagnostics}>技术诊断</summary>
                                <p>{errorText}</p>
                            </details>
                        )}
                    </>
                )}
            </details>
        );
    }

    function read() {
        const selectedHost = ports.selectedHost();
        const readState = ports.readState();
        const reports = healthReports(ports, selectedHost, readState.error);
        return { selectedHost, reports, readState };
    }

    function renderDetails({ selectedHost, reports, readState }: ReturnType<typeof read>) {
        const first = !list.children.length;
        const root = list.getRootNode() as ShadowRoot | Document;
        const active = root.activeElement;
        const focus = active?.getAttribute("data-focus");
        const focusedHost = active?.closest(".health-host")?.getAttribute("data-key");
        const prefix = readState.error ? "上次记录 · " : "";
        const sorted = reports.toSorted(
            (first, second) =>
                Number(second.key === selectedHost) - Number(first.key === selectedHost),
        );
        const rows = sorted.map((host) => <HostRow key={host.key} host={host} prefix={prefix} />);
        renderVue(<Fragment>{rows}</Fragment>, list);
        if (first)
            sorted.forEach((host, index) => {
                const section = list.children[index];
                if (section instanceof HTMLDetailsElement)
                    section.open =
                        host.key === selectedHost || (selectedHost === "all" && host.attention);
            });
        if (!focus || active === root.activeElement) return;
        const targets = [...list.querySelectorAll<HTMLElement>("[data-focus]")];
        (
            targets.find((node) => node.getAttribute("data-focus") === focus) ||
            targets.find((node) => node.getAttribute("data-focus") === focusedHost)
        )?.focus({ preventScroll: true });
    }

    function headerNotice({ reports, readState }: ReturnType<typeof read>, summary: string) {
        if (ports.snapshot().offline || readState.error) return summary;
        const affected = reports.filter((host) => host.attention);
        if (affected.some((host) => host.key === "service")) return "部分数据未更新";
        return affected.length ? `${affected.length} 台主机需检查` : "";
    }

    function updateReadStatus({ readState, reports, selectedHost }: ReturnType<typeof read>) {
        view.reading = !readState.loaded && !readState.error;
        view.unavailable = "";
        if (ports.snapshot().offline) view.unavailable = "看板暂时离线";
        else if (readState.error)
            view.unavailable = readState.loaded ? "会话列表暂时无法更新" : "暂时无法读取会话";
        view.incomplete = reports.some((host) => {
            if (host.key === selectedHost && host.canConnect) return true;
            if (selectedHost !== "all" && host.key !== selectedHost) return false;
            return host.unread || (host.attention && !host.lastRead);
        });
    }

    function render() {
        const reading = read();
        const { selectedHost, reports, readState } = reading;
        const current = reports.find((host) => host.key === selectedHost);
        const others = reports.filter(
            (host) =>
                host.key !== selectedHost &&
                host.key !== "service" &&
                host.attention &&
                !host.unsupported,
        ).length;
        const attention = reports.some((host) => host.attention);
        const ready = current?.ready && !attention;
        const summary = healthSummary(ports.snapshot(), current, readState, ready, others);
        const otherHosts = current && others ? ` · 另有 ${others} 台主机需要处理` : "";
        const readError = reports.some((host) => host.key === "service")
            ? " · 另有资料读取问题"
            : "";
        const managementNotices = unsupportedNotices(reports);
        view.message = [`${summary}${otherHosts}${readError}`, ...managementNotices].join(" · ");
        view.notice = headerNotice(reading, summary);
        updateReadStatus(reading);
        view.tone = attention ? "error" : ready ? "ready" : "";
        if (detail.open) renderDetails(reading);
    }

    function openDetails() {
        const reading = read();
        const { selectedHost } = reading;
        if (list.getAttribute("data-scope") !== selectedHost) renderVue(null, list);
        list.setAttribute("data-scope", selectedHost);
        renderDetails(reading);
        detail.showModal();
    }

    return { render, view, openDetails, recheck };
}

function unsupportedNotices(reports: HealthReport[]) {
    return [...new Set(reports.filter((host) => host.unsupported).map(({ status }) => status))];
}
