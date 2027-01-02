export function roomsBaseUrl(
    raw: string | undefined = import.meta.env.VITE_ROOMS_URL as string | undefined,
): URL | null {
    if (!raw) {
        return null;
    }
    try {
        const url = new URL(raw);
        return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
    } catch {
        return null;
    }
}
