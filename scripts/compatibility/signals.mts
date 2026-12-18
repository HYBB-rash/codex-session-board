type Layer =
    | "product-adapter"
    | "official-semantics"
    | "acceptance-tool"
    | "infrastructure"
    | "official-identity"
    | "repair-agent"
    | "review-policy"
    | "delivery"
    | "insufficient-evidence";
interface Phase {
    name: string;
    status: string;
    error?: { code?: string };
    exitCode?: number | null;
    signal?: string | null;
    transient?: boolean;
    windowErrors?: { phase: string }[];
}
interface RecordView {
    status: string;
    failedWindow?: { name: string; status?: string; version?: string };
    windows?: Record<string, { version: string; status: string }>;
    steps: Phase[];
    repair?: { method: string };
    preparation?: unknown;
    primaryFailure?: { step: string | null };
    bindingReplay?: { historicalOnly?: boolean };
}

function possibilities(hypotheses: Layer[], next: string) {
    return { certainty: "unresolved", hypotheses, next };
}

function observed(layer: Layer, next: string) {
    return { certainty: "boundary-observed", hypotheses: [layer], next };
}

function windowFailure(stage: Phase) {
    if (stage.windowErrors?.some((event) => event.phase === "ownership-lost"))
        return possibilities(
            ["infrastructure", "official-identity"],
            "核对本轮进程、套接字和客户端身份；不要重用旧窗口。",
        );
    if (stage.name.endsWith("-proof"))
        return possibilities(
            ["acceptance-tool", "insufficient-evidence"],
            "核对 case、原始事件和独立回执校验；修订工具须重放正常、失败和缺证反例。",
        );
    if (stage.name.includes("-zh-"))
        return possibilities(
            ["product-adapter", "acceptance-tool", "official-semantics"],
            "对照同版本英文窗口、原生翻译和语言夹具。受控语言结果不能授权产品维修。",
        );
    return possibilities(
        ["product-adapter", "official-semantics", "acceptance-tool", "infrastructure"],
        "先看首次窗口异常、原生命令、焦点和任务读回；在相同包上独立对照已知正常窗口。",
    );
}

function cause(stage: Phase) {
    const { name, error } = stage;
    if (error?.code === "ERR_TOOL_UNAVAILABLE")
        return observed(
            "infrastructure",
            "所需工具在执行环境中不可用。核对路径和执行权限，再运行原命令。",
        );
    if (error?.code === "ERR_ACCEPTANCE_SELF_CHECK")
        return observed(
            "acceptance-tool",
            "负向对照未被明确拒绝。单独审查验收实现，重放首个失败、正常样本和负例，禁止修改产品来消除诊断。",
        );
    if (/^(agent-[12]|audit-edits)$/.test(name))
        return observed(
            "repair-agent",
            "核对进程状态、预算、nonce、输出和修改范围；处理原因后方可显式重跑。",
        );
    if (name === "rpm-verification" || name === "signed-feed")
        return observed(
            "official-identity",
            "检查签名源、NEVRA、安装归属和 RPM 摘要；未确认前不得加载。",
        );
    if (stage.signal || [124, 137, 143].includes(stage.exitCode ?? 0))
        return possibilities(
            ["infrastructure", "insufficient-evidence"],
            "检查超时预算、实际信号、观察记录和系统日志；退出数字本身不能确定信号来源。",
        );
    if (
        ["EACCES", "ENOSPC", "ENOENT", "EMFILE", "EAGAIN", "EIO", "ETIMEDOUT"].includes(
            error?.code ?? "",
        )
    )
        return observed("infrastructure", "检查缺少的输入、工具、权限、磁盘和资源限制。");
    if (name === "corroborate-adapter")
        return possibilities(
            ["acceptance-tool", "official-semantics", "insufficient-evidence"],
            "窗口症状与独立绑定复现不一致。先对照模块导出和探针原始回执，不授权 Agent。",
        );
    if (/^(mode-evidence|diagnose-regression|review-set|evidence-rpm-)/.test(name))
        return possibilities(
            ["official-semantics", "acceptance-tool", "product-adapter"],
            "核对静态定位、已加载工厂和原生契约；不可把未识别的语义当作可维修映射。",
        );
    if (/^(before|after|published|selected|installed)(-zh)?-(candidate|reference|rpm-)/.test(name))
        return windowFailure(stage);
    return other(name);
}

function other(name: string) {
    if (
        /^(isolated-|candidate-|extract-archive|installed-detect|compare-tested-runtime)/.test(name)
    )
        return possibilities(
            ["delivery", "acceptance-tool", "infrastructure", "product-adapter"],
            "核对构建、归档、隔离安装和门禁日志；不得复用这次交付。",
        );
    if (/^(claim-task|seal-qualification|signed-set|prepare-source|clean-patch-replay)$/.test(name))
        return possibilities(
            ["review-policy", "insufficient-evidence"],
            "复核任务锁、已拒绝的登记与提案来源；不得以新目录规避拒绝。",
        );
    if (
        /^(extract-reference|install-rpm-|private-rpm|launcher-admission|desktop-handoff|build-digests|published-identity)/.test(
            name,
        )
    )
        return possibilities(
            ["official-identity", "infrastructure", "insufficient-evidence"],
            "核对签名包、运行时清单、桌面入口和私有安装归属，保留原版入口。",
        );
    return possibilities(
        ["insufficient-evidence"],
        "检查 failure.log、阶段记录和输入摘要；保留现场，人工复核。",
    );
}

function failedPhase(record: RecordView) {
    if (record.primaryFailure)
        return record.steps.find((s) => s.name === record.primaryFailure?.step);
    const first = record.steps.find((s) => s.status === "failed");
    if (first) return first;
    const agent = record.steps.findLast((s) => s.name.startsWith("agent-"));
    return agent?.transient ? agent : undefined;
}

export function diagnosis(record: RecordView) {
    if (record.status !== "blocked") {
        if (record.status !== "pending") return null;
        if (record.preparation) return observed("delivery", "未修改源码，复核与现行发行包的差异。");
        if (record.repair?.method === "verified-profile")
            return observed(
                "official-identity",
                "控制器只生成精确构建登记；独立核对每个登记项，不等于正式准入。",
            );
        if (record.bindingReplay && !record.bindingReplay.historicalOnly)
            return observed(
                "product-adapter",
                "原适配器在独立绑定复现中失效；检查补丁和新旧窗口复验，再决定是否采纳。",
            );
        return null;
    }
    return incident(record);
}

function incident(record: RecordView) {
    const stage = failedPhase(record);
    const loss = record.failedWindow;
    if (loss?.status && loss.name === stage?.name) {
        const prior = record.windows?.[loss.name.replace(/^after-/, "before-")];
        if (
            loss.name.startsWith("after-") &&
            prior?.version === loss.version &&
            prior?.status === "pass"
        )
            return {
                stage: stage.name,
                ...observed(
                    "product-adapter",
                    "同一构建在补丁前通过，补丁后已独立核实退化回执。拒绝该补丁，复核新旧适配与时序。",
                ),
            };
        if (loss.name.startsWith("installed-"))
            return {
                stage: stage.name,
                ...possibilities(
                    ["delivery", "product-adapter", "acceptance-tool"],
                    "安装后交互有退化回执。比较源码和安装后的启动器、运行时与窗口状态。",
                ),
            };
    }
    return { stage: stage?.name ?? null, ...(stage ? cause(stage) : other("")) };
}
