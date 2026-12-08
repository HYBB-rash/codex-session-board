import type { CloudConversation } from "../../extensions/cloud-directory.js";

export const cloudConfirmationChannel = "codex-enhancer:cloud-confirmation";
export const cloudRecordsChangedChannel = "codex-enhancer:cloud-records-changed";

export type CloudConfirmation = { revision: number; row: CloudConversation };
