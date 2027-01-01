import type { RoomInvite } from '../rooms/protocol.js';

export const INVITE_PREFIX = '#r=';

export function isInviteHash(hash: string): boolean {
    return hash.startsWith(INVITE_PREFIX);
}

export function takeInviteHash(): string | null {
    const { hash, pathname, search } = window.location;
    if (!isInviteHash(hash)) return null;
    history.replaceState(null, '', pathname + search);

    return hash;
}

export function inviteLink(invite: RoomInvite, base: { origin: string; pathname: string }): string {
    return `${base.origin}${base.pathname}${INVITE_PREFIX}${invite.room}.${invite.key}`;
}
