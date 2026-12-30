import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite } from '../rooms/protocol.js';

const INVITE_PREFIX = '#r=';

export function parseInvite(hash: string): RoomInvite | null {
    if (!isInviteHash(hash)) {
        return null;
    }
    const body = hash.slice(INVITE_PREFIX.length);
    const separator = body.indexOf('.');
    if (separator < 0) {
        return null;
    }
    const room = body.slice(0, separator);
    const key = body.slice(separator + 1);
    if (!ROOM_ID_PATTERN.test(room) || !ROOM_KEY_PATTERN.test(key)) {
        return null;
    }
    return { room, key };
}

export function inviteLink(invite: RoomInvite, base: { origin: string; pathname: string }): string {
    return `${base.origin}${base.pathname}${INVITE_PREFIX}${invite.room}.${invite.key}`;
}

export function isInviteHash(hash: string): boolean {
    return hash.startsWith(INVITE_PREFIX);
}
