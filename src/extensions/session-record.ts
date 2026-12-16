import type { Phase } from "./activity.js";
import type { CloudRetry } from "./cloud-activity.js";
import type { CloudPhaseConflict } from "./cloud-directory.js";
import type { RequestIdentity } from "./cloud-requests.js";
import type { WritableCloudOrigin } from "./desktop/cloud-mutation.js";
import type { HistoricalPlacement } from "./placement.js";
import type { Priority } from "./priority-types.js";

import type { CloudState } from "./session-intent.js";

export interface CardRecord {
    cloudChoice?: CloudState;
    cloudRecordInvalid?: true;
    legacyPlacement?: HistoricalPlacement | null;
    execution?: Phase;
    decision?: "defer";
    note: string;
    version: number;
    inputVersion: number;
    inputKey?: string;
    confirmedInputKey?: string;
    manual?: boolean;
    priority?: Priority;
    manualTurnId?: string;
    phaseKey?: string;
    cloudInputAt?: number;
    cloudPhaseAt?: number;
    cloudObservedAt?: number;
    cloudHandoffTurn?: string;
    cloudRetry?: CloudRetry;
    cloudRequests?: readonly RequestIdentity[];
    cloudPhaseInvalidated?: true;
    cloudPhaseConflict?: CloudPhaseConflict;
    cloudOrigin?: WritableCloudOrigin;
    pendingPhaseKey?: string;
    previewTurnId?: string;
    selectedAt?: number;
    reason?: string;
    deferred?: { sectionVersion: string; reason: string };
}
