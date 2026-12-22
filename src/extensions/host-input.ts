import { turnInput } from "./activity.js";
import type { Turn } from "./desktop/connection.js";
import type { CardRecord } from "./session-record.js";

export interface ObservedInput {
    inputKey?: string | null;
    lastInput?: string;
    inputVersion?: number;
    turnId?: string | null;
}

export interface InputHint {
    ledger: string;
    key: string;
    version: number;
    inputVersion: number;
}

function belongsTo(input: string | undefined, id: string | undefined) {
    if (!input || !id) return false;
    try {
        const parsed: unknown = JSON.parse(input);
        return (
            Array.isArray(parsed) &&
            parsed[0] === id &&
            Array.isArray(parsed[1]) &&
            parsed[1].length > 0 &&
            parsed[1].every((value) => typeof value === "string" && value.length > 0)
        );
    } catch {
        return false;
    }
}

export function cachedInput(
    hint: InputHint | undefined,
    ledger: string | undefined,
    current: CardRecord,
    turn?: Turn,
): ObservedInput | undefined {
    if (
        !hint ||
        !ledger ||
        hint.ledger !== ledger ||
        !turn ||
        hint.version !== current.version ||
        !Number.isSafeInteger(hint.inputVersion) ||
        hint.inputVersion < current.inputVersion ||
        !belongsTo(hint.key, turn.id)
    )
        return;
    return { lastInput: hint.key, inputVersion: hint.inputVersion, turnId: turn.id };
}

export function visibleInputVersion(current: CardRecord, observed?: ObservedInput) {
    return Math.max(current.inputVersion, observed?.inputVersion ?? 0);
}

export function readInput(current: CardRecord, read: ObservedInput | undefined, turn?: Turn) {
    const inputKey = turnInput(turn);
    const previous =
        read?.lastInput && (read.inputVersion ?? 0) >= current.inputVersion
            ? read.lastInput
            : current.inputKey;
    const version = visibleInputVersion(current, read);
    const lastInput = inputKey ?? (belongsTo(previous, turn?.id) ? previous : undefined);
    return {
        inputKey,
        ...(lastInput && { lastInput }),
        inputVersion: inputKey && previous !== inputKey ? version + 1 : version,
    };
}

export function saveInput(
    current: CardRecord,
    read: ObservedInput | undefined,
    latest: Turn | undefined,
    confirm = false,
) {
    const { inputKey, inputVersion } = readInput(current, read, latest);
    return inputKey
        ? { inputKey, inputVersion, ...(confirm && { confirmedInputKey: inputKey }) }
        : {};
}

export function differentHead(observed: ObservedInput | undefined, latest?: Turn) {
    return (
        (observed?.turnId ?? null) !== (latest?.id ?? null) ||
        (observed?.lastInput ?? null) !== turnInput(latest)
    );
}

export function needsInputConfirmation(record: CardRecord, read?: ObservedInput) {
    return Boolean(
        read?.lastInput && record.confirmedInputKey && record.confirmedInputKey !== read.lastInput,
    );
}
