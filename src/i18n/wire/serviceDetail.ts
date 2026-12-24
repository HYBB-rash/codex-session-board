export const serviceWire = {
    local: "本机",
    untitled: "未命名会话",
    wait: "。等待会话变化，或点击「重新核对」。",
    pages: "会话列表达到分页上限（",
    pageSuffix: " 页）",
    history: " 个会话的历史暂不可读",
    archive: "归档结果仍无法核对：",
    restored: "会话已恢复，当前位置 ",
    unassigned: "未归列",
    separator: "。",
} as const;

export const serviceDetailWire = {
    wait: (reason: string) => reason + serviceWire.wait,
    pages: (count: number) => serviceWire.pages + count + serviceWire.pageSuffix,
    history: (count: number) => count + serviceWire.history,
    archive: (reason: string) => serviceWire.archive + reason,
    restored: (section: string | undefined, reason: string) =>
        serviceWire.restored + (section ?? serviceWire.unassigned) + serviceWire.separator + reason,
};
