import type { Phase } from "./activity.js";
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
    cloudPhaseAt?: number;
    cloudObservedAt?: number;
    cloudPhaseInvalidated?: true;
    cloudOrigin?: WritableCloudOrigin;
    pendingPhaseKey?: string;
    previewTurnId?: string;
    selectedAt?: number;
    reason?: string;
    deferred?: { sectionVersion: string; reason: string };
}
