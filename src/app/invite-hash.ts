export const INVITE_PREFIX = '#r=';

export function isInviteHash(hash: string): boolean {
    return hash.startsWith(INVITE_PREFIX);
}
