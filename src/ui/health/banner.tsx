import { Fragment, render as renderVue } from "vue";
import type { HealthReport } from "./report";

interface HealthElements {
    banner: HTMLElement;
    summary: HTMLElement;
    more: HTMLButtonElement;
    detail: HTMLDialogElement;
    list: HTMLElement;
    recheck: HTMLButtonElement;
    detailHelp: HTMLButtonElement;
    connectionHelp: HTMLButtonElement;
    recovery: HTMLDialogElement;
    recoveryRecheck: HTMLButtonElement;
}

interface HealthPorts {
    reports(): HealthReport[];
    selectedHost(): string;
    readState(): { error: string | null; loaded: boolean };
    date(value: number): string;
    request(path: "/api/connect" | "/api/refresh", body: object): Promise<unknown>;
    load(): Promise<void>;
    announce(message: string, error?: boolean): void;
}

function hostReadInstructions(host: HealthReport) {
    if (host.canConnect) return "此主机未启用连接。点击下方连接按钮后，再查看读取结果。";
    if (host.key === "service") return "请重新检查。仍未恢复时，可把技术诊断提供给维护者。";
    if (host.attention)
        return "请先确认这台主机的 Codex 是否可用，再点击“重新检查”。仍未恢复时，可把技术诊断提供给维护者。";
    return "需要更新结果时，可点击“重新检查”。";
}

function healthSummary(
    current: HealthReport | undefined,
    { error, loaded }: ReturnType<HealthPorts["readState"]>,
    ready: boolean | undefined,
    others: number,
) {
    if (error) return `看板连接暂时断开，${loaded ? "显示上次结果" : "尚未读取会话"}`;
    if (current) return `${current.label}${ready ? " · 连接正常" : `：${current.status}`}`;
    if (others) return `有 ${others} 台主机需要处理`;
    return "请选择主机查看读取与连接情况";
}

export function mountBoardHealth(ui: HealthElements, ports: HealthPorts) {
    const { detail, list, recovery } = ui;
    const connecting = new Set<string>();

    function reportError(error: unknown) {
        ports.announce(error instanceof Error ? error.message : String(error), true);
    }

    async function connect(button: HTMLButtonElement, hostId: string) {
        if (connecting.has(hostId)) return;
        connecting.add(hostId);
        button.disabled = true;
        try {
            await ports.request("/api/connect", { hostId });
            await ports.load();
        } catch (error) {
            reportError(error);
        } finally {
            connecting.delete(hostId);
            button.disabled = false;
            render();
        }
    }

    function HostDetails({
        host,
        initiallyOpen,
        oldRecord,
    }: {
        host: HealthReport;
        initiallyOpen: boolean;
        oldRecord: string;
    }) {
        const { hostId, key } = host;
        const diagnostics = `diagnostics:${key}`;
        const errorText = host.diagnostics.map(([label, error]) => `${label}：${error}`).join("\n");
        const lastRead = host.lastRead
            ? `上次成功读取：${ports.date(host.lastRead)}`
            : "缓存时间未提供，不能确认资料是否最新。";
        return (
            <details
                class="health-host"
                data-key={key}
                ref={(element) => {
                    if (initiallyOpen && element instanceof HTMLDetailsElement) element.open = true;
                }}>
                <summary data-focus={key}>{`${host.label}：${oldRecord}${host.status}`}</summary>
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
                                onClick={(event) =>
                                    connect(event.currentTarget as HTMLButtonElement, hostId)
                                }>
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

    function renderDetails(reports = ports.reports()) {
        const selectedHost = ports.selectedHost();
        const first = !list.children.length;
        const root = list.getRootNode() as ShadowRoot | Document;
        const active = root.activeElement;
        const focus = active?.getAttribute("data-focus");
        const focusedHost = active?.closest(".health-host")?.getAttribute("data-key");
        const oldRecord = ports.readState().error ? "上次记录 · " : "";
        const sorted = reports.toSorted(
            (first, second) =>
                Number(second.key === selectedHost) - Number(first.key === selectedHost),
        );
        const rows = sorted.map((host) => {
            const selected =
                host.key === selectedHost || (selectedHost === "all" && host.attention);
            return (
                <HostDetails
                    key={host.key}
                    host={host}
                    oldRecord={oldRecord}
                    initiallyOpen={first && selected}
                />
            );
        });
        renderVue(<Fragment>{rows}</Fragment>, list);
        if (!focus || active === root.activeElement) return;
        const targets = [...list.querySelectorAll<HTMLElement>("[data-focus]")];
        (
            targets.find((node) => node.getAttribute("data-focus") === focus) ||
            targets.find((node) => node.getAttribute("data-focus") === focusedHost)
        )?.focus({ preventScroll: true });
    }

    function render() {
        const selectedHost = ports.selectedHost();
        const reports = ports.reports(),
            current = reports.find((host) => host.key === selectedHost);
        const readState = ports.readState();
        const others = reports.filter(
            (host) =>
                host.key !== selectedHost &&
                host.key !== "service" &&
                host.attention &&
                !host.unsupported,
        ).length;
        const attention = reports.some((host) => host.attention);
        const ready = current?.ready && !attention;
        const summary = healthSummary(current, readState, ready, others);
        const otherHosts = current && others ? ` · 另有 ${others} 台主机需要处理` : "";
        const readError = reports.some((host) => host.key === "service")
            ? " · 另有资料读取问题"
            : "";
        const managementNotices = unsupportedNotices(reports);
        const message = [`${summary}${otherHosts}${readError}`, ...managementNotices].join(" · ");
        if (ui.summary.textContent !== message) ui.summary.textContent = message;
        ui.banner.className = `health${attention ? " error" : ready ? " ready" : ""}`;
        if (detail.open) renderDetails(reports);
    }

    function bindRecheck(button: HTMLButtonElement, after?: () => void) {
        button.onclick = async () => {
            button.disabled = true;
            try {
                await ports.request("/api/refresh", {});
                await ports.load();
                after?.();
            } catch (error) {
                reportError(error);
            } finally {
                button.disabled = false;
            }
        };
    }

    ui.more.onclick = () => {
        const selectedHost = ports.selectedHost();
        if (list.getAttribute("data-scope") !== selectedHost) renderVue(null, list);
        list.setAttribute("data-scope", selectedHost);
        renderDetails();
        detail.showModal();
    };
    ui.connectionHelp.onclick = ui.detailHelp.onclick = () => recovery.showModal();
    bindRecheck(ui.recheck);
    bindRecheck(ui.recoveryRecheck, () => {
        recovery.close();
        ports.announce("已请求重新检查连接，请查看上方连接状态。");
    });
    return { render };
}

function unsupportedNotices(reports: HealthReport[]) {
    return [...new Set(reports.filter((host) => host.unsupported).map(({ status }) => status))];
}
