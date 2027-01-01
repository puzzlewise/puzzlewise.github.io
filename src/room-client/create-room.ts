import type { CreateFailure, CreateResult } from '../app/room-entry.js';
import { reportRoom } from '../app/room-report.js';
import type { GameState } from '../model/types.js';
import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite } from '../rooms/protocol.js';
import { createRequestOf } from './room-game.js';

const FAILURES: Partial<Record<number, CreateFailure>> = {
    426: 'update',
    429: 'too-many',
    503: 'closed-today',
};

export async function createRoom(state: GameState, order: readonly number[], base: URL): Promise<CreateResult> {
    let body: string;
    try {
        body = JSON.stringify(createRequestOf(state, order));
    } catch (error) {
        reportRoom('failed', 'create', error);
        return { failed: 'refused' };
    }
    let response: Response;
    try {
        response = await fetch(new URL('/rooms', base), { method: 'POST', body });
    } catch (error) {
        reportRoom('failed', 'create', error);
        return { failed: 'unreachable' };
    }
    const invite = response.status === 201 ? await readInvite(response) : null;
    if (invite) return { invite };
    reportRoom('failed', 'create', response.status);

    return { failed: FAILURES[response.status] ?? 'refused' };
}

async function readInvite(response: Response): Promise<RoomInvite | null> {
    try {
        const { room, key } = await response.json() as Record<string, unknown>;
        if (typeof room !== 'string' || typeof key !== 'string') return null;
        return ROOM_ID_PATTERN.test(room) && ROOM_KEY_PATTERN.test(key) ? { room, key } : null;
    } catch {
        return null;
    }
}
