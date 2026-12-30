import { describe, expect, it } from 'vitest';
import { roomsBaseUrl } from './rooms-config.js';

describe('roomsBaseUrl', () => {
    it.each([undefined, '', 'not a url', 'ftp://x'])('has no room server for %s', (raw) => {
        expect(roomsBaseUrl(raw)).toBeNull();
    });

    it('reads the room server address', () => {
        expect(roomsBaseUrl('https://rooms.example/')?.href).toBe('https://rooms.example/');
    });
});
