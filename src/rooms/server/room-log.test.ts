import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROOM_KEY_PATTERN } from '../protocol.js';
import type { RoomLogLine } from './room-core.js';
import { errorText, writeLog } from './room-log.js';

const KEY = 'ab'.repeat(16);

describe('errorText', () => {
    it('masks anything shaped like a room key and keeps the room id', () => {
        const thrown = new Error(`fetch failed: /rooms/0123456789abcdef/socket?v=1&key=${KEY}`);

        expect(KEY).toMatch(ROOM_KEY_PATTERN);
        expect(errorText(thrown)).toBe('fetch failed: /rooms/0123456789abcdef/socket?v=1&key=REDACTED');
    });

    it('masks before it cuts, so a key at the cut leaves no part of itself', () => {
        const text = errorText(new Error(`${'x'.repeat(190)}${KEY.toUpperCase()}`));

        expect(text).toBe(`${'x'.repeat(190)}REDACTED`);
    });

    it('cuts the text to 200 characters', () => {
        expect(errorText(new Error('y'.repeat(500)))).toBe('y'.repeat(200));
    });

    it('does not stringify a thrown value that is not an Error', () => {
        expect(errorText({ key: KEY })).toBe('a thrown value that is not an Error');
    });
});

describe('writeLog', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('writes a line that carries an error at error level and any other line as a plain log', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const failed: RoomLogLine = { event: 'refuse', reason: 'closed-today', error: 'the budget did not answer' };
        const created: RoomLogLine = { event: 'create', room: '0123456789abcdef' };

        writeLog(failed);
        writeLog(created);

        expect(error.mock.calls).toEqual([[failed]]);
        expect(log.mock.calls).toEqual([[created]]);
    });
});
