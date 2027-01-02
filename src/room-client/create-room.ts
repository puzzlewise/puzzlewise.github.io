import type { CreateFailure, CreateResult } from '../app/room-entry.js';
import { reportRoom } from '../app/room-report.js';
import type { GameState } from '../model/types.js';
import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomError, type RoomInvite } from '../rooms/protocol.js';
import { createRequestOf } from './room-game.js';

const FAILURES: Partial<Record<RoomError, CreateFailure>> = {
    update: 'update',
    'too-many': 'too-many',
    'closed-today': 'closed-today',
    invalid: 'refused',
    'too-large': 'refused',
};

export async function createRoom(
    state: GameState,
    order: readonly number[],
    base: URL,
    signal: AbortSignal,
): Promise<CreateResult | null> {
    let body: string;
    try {
        body = JSON.stringify(createRequestOf(state, order));
    } catch (error) {
        reportRoom('failed', 'create', error);
        return { failed: 'refused' };
    }
    let response: Response;
    try {
        response = await fetch(new URL('/rooms', base), { method: 'POST', body, signal });
    } catch (error) {
        if (signal.aborted) return null;
        reportRoom('failed', 'create', error);
        return { failed: 'unreachable' };
    }
    const answer = await readAnswer(response);
    if (signal.aborted) return null;
    const invite = response.status === 201 ? inviteIn(answer) : null;
    if (invite) return { invite };
    reportRoom('failed', 'create', response.status === 201 ? new Error('unreadable invite') : response.status);

    return { failed: failureIn(answer) };
}

async function readAnswer(response: Response): Promise<Record<string, unknown>> {
    try {
        return (await response.json() ?? {}) as Record<string, unknown>;
    } catch {
        return {};
    }
}

function inviteIn({ room, key }: Record<string, unknown>): RoomInvite | null {
    if (typeof room !== 'string' || typeof key !== 'string') return null;
    return ROOM_ID_PATTERN.test(room) && ROOM_KEY_PATTERN.test(key) ? { room, key } : null;
}

function failureIn({ error }: Record<string, unknown>): CreateFailure {
    const known = typeof error === 'string' && Object.hasOwn(FAILURES, error);
    return (known ? FAILURES[error as RoomError] : undefined) ?? 'unknown';
}
