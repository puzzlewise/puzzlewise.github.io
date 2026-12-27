import { describe, expect, it } from 'vitest';
import { ALLOWED_ORIGINS as PROXY_ORIGINS } from '../../worker/image-proxy.js';
import { ALLOWED_ORIGINS, isAllowedOrigin, matchRoute } from './request-rules.js';

const ROOM = '0123456789abcdef';
const LEGACY_ORIGINS = ['https://adrianschmidt.github.io'];

describe('ALLOWED_ORIGINS', () => {
    it('is the list of the image proxy without the legacy site', () => {
        expect(PROXY_ORIGINS.filter((origin) => !LEGACY_ORIGINS.includes(origin))).toEqual(ALLOWED_ORIGINS);
    });
});

describe('isAllowedOrigin', () => {
    it.each([
        'https://puzzlewise.github.io',
        'http://localhost:5173',
        'http://127.0.0.1:4173',
        'http://192.168.1.20:5173',
        'http://10.0.0.5:5173',
        'http://172.20.1.1:5173',
    ])('allows %s', (origin) => {
        expect(isAllowedOrigin(origin)).toBe(true);
    });

    it.each([
        null,
        '',
        'null',
        'not a url',
        'https://adrianschmidt.github.io',
        'https://puzzlewise.github.io.evil.example',
        'http://puzzlewise.github.io',
        'https://localhost:5173',
        'http://172.32.0.1:5173',
        'http://example.com',
    ])('refuses %s', (origin) => {
        expect(isAllowedOrigin(origin)).toBe(false);
    });
});

describe('matchRoute', () => {
    it('routes room creation and the room socket', () => {
        expect(matchRoute('POST', '/rooms')).toEqual({ kind: 'create' });
        expect(matchRoute('GET', `/rooms/${ROOM}/socket`)).toEqual({ kind: 'socket', room: ROOM });
    });

    it.each([
        ['GET', '/rooms'],
        ['POST', '/rooms/'],
        ['POST', `/rooms/${ROOM}/socket`],
        ['GET', '/rooms/short/socket'],
        ['GET', `/rooms/${ROOM}${ROOM}/socket`],
        ['GET', `/rooms/${ROOM.toUpperCase()}/socket`],
        ['GET', `/rooms/${ROOM}/socket/`],
        ['GET', `/rooms/${ROOM}`],
        ['GET', '/'],
    ])('has no route for %s %s', (method, pathname) => {
        expect(matchRoute(method, pathname)).toBeNull();
    });
});
