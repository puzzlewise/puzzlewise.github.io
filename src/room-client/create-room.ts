import type { GameState } from '../model/types.js';
import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite } from '../rooms/protocol.js';
import { inviteLink } from '../app/invite-hash.js';
import { createRequestOf } from './room-game.js';
import { roomsBaseUrl } from '../app/rooms-config.js';

export async function createRoom(
    state: GameState | undefined,
    order: readonly number[],
    base: URL | null = roomsBaseUrl(),
): Promise<string> {
    if (!base) throw new Error('This version cannot open rooms');
    if (!state) throw new Error('There is no puzzle to share');

    const response = await fetch(new URL('/rooms', base), {
        method: 'POST',
        body: JSON.stringify(createRequestOf(state, order)),
    }).catch(() => null);
    if (!response) throw new Error('The room server could not be reached');
    const invite = response.status === 201 ? await readInvite(response) : null;
    if (!invite) throw new Error(`The room server did not create a room (${response.status})`);

    return inviteLink(invite, window.location);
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
