/**
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ROOM_RECORD_KEY,
    forgetRoom,
    markShowing,
    readRoomRecord,
    rememberRoom,
} from './room-record.js';

const ROOM = '0123456789abcdef';
const OTHER_ROOM = 'aaaaaaaaaaaaaaaa';
const KEY = '0123456789abcdef0123456789abcdef';
const INVITE = { room: ROOM, key: KEY };
const STORED = `{"v":1,"invite":{"room":"${ROOM}","key":"${KEY}"},"showing":"room"}`;

function stored(): string | null {
    return localStorage.getItem(ROOM_RECORD_KEY);
}

function throwQuota(): never {
    throw new Error('quota');
}

describe('room record', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => vi.restoreAllMocks());

    it('stores the invite and what is showing under puzzle-room', () => {
        expect(rememberRoom(INVITE)).toBe(true);

        expect(localStorage.getItem('puzzle-room')).toBe(STORED);
        expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'room' });
    });

    it('replaces an earlier record and shows the room again', () => {
        rememberRoom({ room: OTHER_ROOM, key: KEY });
        markShowing('own', null);

        rememberRoom(INVITE);

        expect(stored()).toBe(STORED);
    });

    it('ignores fields it does not know', () => {
        localStorage.setItem(
            ROOM_RECORD_KEY,
            JSON.stringify({ v: 1, invite: { ...INVITE, extra: 1 }, showing: 'own', puzzle: {} }),
        );

        expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'own' });
    });

    it('reads no room when there is no entry', () => {
        expect(readRoomRecord()).toBeNull();
    });

    it.each([
        ['text that is not JSON', 'nonsense'],
        ['JSON null', 'null'],
        ['another version', JSON.stringify({ v: 2, invite: INVITE, showing: 'room' })],
        ['no invite', JSON.stringify({ v: 1, showing: 'room' })],
        ['a bad room', JSON.stringify({ v: 1, invite: { room: 'abc', key: KEY }, showing: 'room' })],
        ['a bad key', JSON.stringify({ v: 1, invite: { room: ROOM, key: `${KEY}0` }, showing: 'room' })],
        ['a key that is not text', JSON.stringify({ v: 1, invite: { room: ROOM, key: [KEY] }, showing: 'room' })],
        ['an unknown showing', JSON.stringify({ v: 1, invite: INVITE, showing: 'both' })],
    ])('reads %s as no room and leaves it in place', (_, text) => {
        localStorage.setItem(ROOM_RECORD_KEY, text);

        expect(readRoomRecord()).toBeNull();
        markShowing('own', null);
        forgetRoom(ROOM);

        expect(stored()).toBe(text);
    });

    it('reads no room when storage throws', () => {
        rememberRoom(INVITE);
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(throwQuota);

        expect(readRoomRecord()).toBeNull();
    });

    it('reports a write that storage refuses', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(throwQuota);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        expect(rememberRoom(INVITE)).toBe(false);

        expect(warn).toHaveBeenCalledExactlyOnceWith('[rooms] failed: remember (Error: quota)');
    });

    it.each([ROOM, null])('marks what is showing for room %s', (room) => {
        rememberRoom(INVITE);

        markShowing('own', room);

        expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'own' });
    });

    it('leaves the record of another room as it is', () => {
        rememberRoom(INVITE);

        markShowing('own', OTHER_ROOM);
        forgetRoom(OTHER_ROOM);

        expect(stored()).toBe(STORED);
    });

    it('writes nothing without a record', () => {
        markShowing('own', null);

        expect(stored()).toBeNull();
    });

    it('forgets the room it names', () => {
        rememberRoom(INVITE);

        forgetRoom(ROOM);

        expect(stored()).toBeNull();
    });

    it('does not throw when storage refuses to mark or forget', () => {
        rememberRoom(INVITE);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(throwQuota);
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(throwQuota);
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        markShowing('own', ROOM);
        forgetRoom(ROOM);

        expect(stored()).toBe(STORED);
    });
});
