import { ROOM_ID_PATTERN } from '../protocol.js';

export const ALLOWED_ORIGINS: readonly string[] = ['https://puzzlewise.github.io'];

const DEV_HOSTNAME =
    /^(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

export function isAllowedOrigin(origin: string | null): boolean {
    if (origin === null) return false;
    if (ALLOWED_ORIGINS.includes(origin)) return true;

    let parsed: URL;
    try {
        parsed = new URL(origin);
    } catch {
        return false;
    }

    return parsed.protocol === 'http:' && DEV_HOSTNAME.test(parsed.hostname);
}

export type Route = { kind: 'create' } | { kind: 'socket'; room: string };

export function matchRoute(method: string, pathname: string): Route | null {
    if (method === 'POST' && pathname === '/rooms') return { kind: 'create' };
    if (method !== 'GET') return null;

    const [empty, rooms, room, socket, ...rest] = pathname.split('/');
    if (empty !== '' || rooms !== 'rooms' || socket !== 'socket' || rest.length > 0) return null;

    return ROOM_ID_PATTERN.test(room) ? { kind: 'socket', room } : null;
}
