import { Fragment, onScopeDispose, render as renderVue, shallowReactive, watch } from "vue";
import { stateName } from "../../i18n/common.js";
import { getLocale } from "../../i18n/core.js";
import { diagnosticLabel, healthStatus, healthText } from "../../i18n/health.js";
import type { BoardSnapshot, BoardWritePorts } from "../controller";
import { type HealthReport, type HealthSources, healthReports } from "./report";

interface HealthPorts extends HealthSources, Pick<BoardWritePorts, "announce" | "load"> {
    selectedHost(): string;
    workOnly(): boolean;
    readState(): { error: string | null; loaded: boolean };
    request(path: "/api/connect" | "/api/refresh", body: object): Promise<unknown>;
}

function connectionNotice(
    snapshot: BoardSnapshot,
    { error, loaded }: ReturnType<HealthPorts["readState"]>,
    reports: HealthReport[],
) {
    if (snapshot.offline) return snapshot.health.error || "看板离线";
    if (error) return loaded ? "会话列表暂时无法更新，显示上次结果" : "暂时无法读取会话";
    const issues = reports.filter((host) => host.attention);
    if (issues.some((host) => host.key === "service")) return "部分数据尚未更新";
    return issues.length ? `${issues.length} 台主机需检查` : "";
}

function orderReports(reports: HealthReport[], selected: string, list: HTMLElement) {
    const positions = new Map(
        Array.from(list.children, (row, index) => [row.getAttribute("data-key"), index] as const),
    );
    if (positions.size) {
        const rank = (host: HealthReport) => positions.get(host.key) ?? positions.size;
        return reports.toSorted((a, b) => rank(a) - rank(b));
    }
    const affected = (host: HealthReport) =>
        host.attention || (host.key === selected && (host.canConnect || host.unread));
    return reports.toSorted(
        (a, b) =>
            Number(b.key === "service") - Number(a.key === "service") ||
            Number(Boolean(affected(b))) - Number(Boolean(affected(a))) ||
            Number(b.key === selected) - Number(a.key === selected),
    );
}

export function createBoardHealth(
    detail: HTMLDialogElement,
    list: HTMLElement,
    ports: HealthPorts,
) {
    const view = shallowReactive({
        message: "",
        workFirst: false,
        tone: "",
        notice: "",
        reading: true,
        unavailable: "",
        incomplete: false,
        checking: false,
        error: "",
    });
    const connecting = new Set<string>();

    function beginCheck(hostId: string | undefined) {
        if (hostId) {
            if (
                connecting.has(hostId) ||
                !read().reports.some((report) => report.hostId === hostId && report.canConnect)
            )
                return false;
            connecting.add(hostId);
            render();
        } else {
            if (view.checking) return false;
            view.checking = true;
        }
        view.error = "";
        return true;
    }

    async function recheck({
        hostId,
        recovery,
    }: {
        hostId?: string;
        recovery?: HTMLDialogElement | null;
    } = {}) {
        if (!beginCheck(hostId)) return;
        try {
            if (hostId) await ports.request("/api/connect", { hostId });
            else await ports.request("/api/refresh", {});
            await ports.load();
            if (ports.readState().error) {
                view.error = "仍然无法读取会话，请稍后再试。";
            } else if (recovery?.open) {
                recovery.close();
                ports.announce("已重新检查连接。");
            }
        } catch (error) {
            view.error = hostId
                ? "未能连接这台主机，请检查远程连接设置。"
                : "重新检查失败，请稍后再试。";
            ports.announce(error instanceof Error ? error.message : String(error), true);
        } finally {
            if (hostId) {
                connecting.delete(hostId);
                render();
            } else view.checking = false;
        }
    }

    function hostStatus(host: HealthReport) {
        const kind = host.ready ? "connected" : host.status;
        const label = healthStatus(kind);
        const status =
            !host.ready && host.cachedAt
                ? healthText("cached", { status: label, date: ports.date(host.cachedAt) })
                : label;
        return { kind, status };
    }

    function HostRow({ host, prior }: { host: HealthReport; prior: boolean }) {
        const { hostId, key } = host;
        const { kind, status } = hostStatus(host);
        const diagnostic = `diagnostics:${key}`;
        const action = host.canConnect && hostId;
        const details = host.diagnostics.map(([kind, reason], index) => {
            const label = kind === "deferred" ? stateName(kind) : diagnosticLabel(kind);
            return (
                <span key={kind} data-diagnostic={kind}>
                    {index > 0 && "\n"}
                    {healthText("detail", { label, reason })}
                </span>
            );
        });
        return (
            <details class="health-host" data-key={key} data-affected={host.attention || undefined}>
                <summary data-focus={key}>
                    <strong>{host.label}</strong>
                    <span class="host-status" data-status={kind}>
                        {prior ? healthText("prior", { status }) : status}
                    </span>
                </summary>
                {host.advice && <p>{host.advice}</p>}
                {action && (
                    <button
                        type="button"
                        data-focus={`connect:${key}`}
                        aria-disabled={connecting.has(action)}
                        onClick={() => recheck({ hostId: action })}>
                        连接这台主机
                    </button>
                )}
                {!host.unsupported && (
                    <details class="diagnostics" data-key={diagnostic}>
                        <summary data-focus={diagnostic}>
                            {details.length ? "读取详情与技术诊断" : "读取详情"}
                        </summary>
                        <p>{host.effects.join("\n")}</p>
                        {host.lastRead ? <p>上次成功读取：{ports.date(host.lastRead)}</p> : null}
                        {details.length > 0 && <p>{details}</p>}
                    </details>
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
        const prior = Boolean(readState.error && readState.loaded);
        const sorted = orderReports(reports, selectedHost, list);
        const rows = sorted.map((host) => <HostRow key={host.key} host={host} prior={prior} />);
        renderVue(<Fragment>{rows}</Fragment>, list);
        if (first) {
            const host = sorted[0];
            const section = list.firstElementChild;
            if (section instanceof HTMLDetailsElement && host)
                section.open = host.attention || (host.key === selectedHost && !!host.canConnect);
        }
        if (!focus || active === root.activeElement) return;
        const targets = [...list.querySelectorAll<HTMLElement>("[data-focus]")];
        (
            targets.find((node) => node.getAttribute("data-focus") === focus) ||
            targets.find((node) => node.getAttribute("data-focus") === focusedHost)
        )?.focus({ preventScroll: true });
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
        const { reports, readState } = reading;
        updateReadStatus(reading);
        const ready = reports.length > 0 && reports.every((host) => host.ready);
        view.notice = connectionNotice(ports.snapshot(), readState, reports);
        view.tone = view.notice ? "error" : ready ? "ready" : "";
        view.message = view.notice || (view.reading ? "正在读取会话…" : "");
        if (detail.open) renderDetails(reading);
    }

    function openDetails() {
        if (detail.open) return;
        view.error = "";
        const snapshot = ports.snapshot();
        const sync = snapshot.cloudSync;
        view.workFirst =
            (!view.notice || ports.workOnly()) &&
            Boolean(snapshot.cloudIssues?.length || (sync && sync.state !== "read"));
        renderVue(null, list);
        renderDetails(read());
        detail.showModal();
        detail.querySelector("h2")?.focus({ preventScroll: true });
        const body = detail.querySelector("#health-body");
        if (body) body.scrollTop = 0;
    }

    watch(getLocale, render, { flush: "sync" });
    onScopeDispose(() => renderVue(null, list));
    return { render, view, openDetails, recheck };
}
