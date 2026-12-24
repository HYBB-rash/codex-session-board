export const archiveIssue = {
    syncing: "正在同步会话，这次未归档。请稍后再点一次“归档”。",
    unsupported: "此连接不支持归档，请在会话所在的设备上操作。",
    unverified: "暂时无法确认会话状态，这次未归档。请刷新后再试。",
    batchMissing: "找不到归档批次",
    batchInvalid: "归档批次不合法",
    idUsed: "归档操作编号已使用",
    fixed: "归档批次名单已固定",
    differentBatch: "会话不在此归档批次",
    version: "归档请求版本与批次登记不符",
    previous: "这条会话已有归档记录，请先核对",
    retry: "归档未生效，请重试",
} as const;
