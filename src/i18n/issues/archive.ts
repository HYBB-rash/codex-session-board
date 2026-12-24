import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { archiveIssue } from "../wire/archive.js";

const archiveReason = messages({
    syncing: {
        "en-US":
            "Sessions are still syncing. The session wasn’t archived. Select “Archive” again later.",
        "zh-CN": "正在同步会话，这次未归档。请稍后再点一次“归档”。",
    },
    unsupported: {
        "en-US": "This connection doesn’t support archiving. Use the device hosting the session.",
        "zh-CN": "此连接不支持归档，请在会话所在的设备上操作。",
    },
    unverified: {
        "en-US":
            "Couldn’t verify the session status. The session wasn’t archived. Refresh and try again.",
        "zh-CN": "暂时无法确认会话状态，这次未归档。请刷新后再试。",
    },
    batchMissing: { "en-US": "Archive batch not found.", "zh-CN": "找不到归档批次" },
    batchInvalid: { "en-US": "Invalid archive batch.", "zh-CN": "归档批次不合法" },
    idUsed: {
        "en-US": "The archive action ID has already been used.",
        "zh-CN": "归档操作编号已使用",
    },
    fixed: {
        "en-US": "Sessions in this archive batch can no longer be changed.",
        "zh-CN": "归档批次名单已固定",
    },
    differentBatch: {
        "en-US": "This session isn’t in the archive batch.",
        "zh-CN": "会话不在此归档批次",
    },
    version: {
        "en-US": "The archive request version doesn’t match the registered batch.",
        "zh-CN": "归档请求版本与批次登记不符",
    },
    previous: {
        "en-US": "This session already has an archive record. Check that record first.",
        "zh-CN": "这条会话已有归档记录，请先核对",
    },
    retry: { "en-US": "The session wasn’t archived. Try again.", "zh-CN": "归档未生效，请重试" },
});

export const archiveDiagnostics = pairDiagnostics(archiveIssue, (key) => archiveReason(key));
