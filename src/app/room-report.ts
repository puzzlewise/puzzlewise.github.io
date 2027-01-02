import { errorName, sanitizeErrorReason } from '../analytics/sanitize-error-reason.js';
import type { TableEdit } from '../game/table-edit.js';

export type RoomEnd =
    | 'gone' | 'full' | 'update' | 'closed-today' | 'too-fast' | 'invalid' | 'unreadable' | 'timeout' | 'lost';

export type SyncFailure = 'error' | 'snapshot' | TableEdit['kind'];

export type RoomClosure =
    | RoomEnd
    | 'code'
    | 'error'
    | 'snapshot'
    | 'cut-differs'
    | 'definition'
    | `out-of-step ${SyncFailure}`;

export function reportRoom(what: 'closed', reason: RoomClosure, errorOrCloseCode?: unknown): void;
export function reportRoom(what: 'resync', reason: SyncFailure): void;
export function reportRoom(what: 'failed', step: 'boot' | 'create' | 'leave' | 'message' | 'remember', error: unknown): void;
export function reportRoom(what: string, reason: string, errorOrCloseCode?: unknown): void {
    const detail = detailOf(errorOrCloseCode);
    // eslint-disable-next-line no-console
    console.warn(`[rooms] ${what}: ${reason}${detail}`);
}

function detailOf(errorOrCloseCode: unknown): string {
    if (errorOrCloseCode === undefined) return '';
    if (typeof errorOrCloseCode === 'number') return ` (code ${errorOrCloseCode})`;

    return ` (${errorName(errorOrCloseCode)}: ${sanitizeErrorReason(errorOrCloseCode)})`;
}
