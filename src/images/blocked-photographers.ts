export const BLOCKED_PHOTOGRAPHER_USERNAMES: readonly string[] = [
    'silverkblack',
];

export function isBlockedPhotographerUrl(profileUrl: string): boolean {
    let parsed: URL;
    try {
        parsed = new URL(profileUrl);
    } catch {
        return false;
    }

    const path = parsed.pathname.toLowerCase();

    return BLOCKED_PHOTOGRAPHER_USERNAMES.some(
        (username) => path === `/@${username.toLowerCase()}`,
    );
}
