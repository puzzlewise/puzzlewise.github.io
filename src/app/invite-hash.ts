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
