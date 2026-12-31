/**
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { makeGameState } from '../test-helpers/fixtures.js';
import { reportRoom } from './room-report.js';
import { createRoomEntry, type OpenRoom, type OpenRoomDeps, type RoomCode, type RoomEntry, type RoomEntryDeps } from './room-entry.js';

vi.mock('../ui/toast.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../ui/toast.js';

const HASH = '#r=0123456789abcdef.0123456789abcdef0123456789abcdef';
const INVITE = { room: '0123456789abcdef', key: '0123456789abcdef0123456789abcdef' };
const BASE = new URL('https://rooms.example/');

vi.mock('./room-report.js', () => ({ reportRoom: vi.fn() }));

describe('createRoomEntry', () => {
    let openRoom: Mock<OpenRoom>;
    let code: RoomCode;
    let loadRoomCode: Mock<() => Promise<RoomCode>>;
    let calls: string[];
    let roomDeps: RoomEntryDeps['roomDeps'];
    let cancelSoloStarts: Mock<() => void>;
    let ensureOwnPuzzle: Mock<() => void>;
    let entry: RoomEntry;

    beforeEach(() => {
        vi.mocked(showToast).mockClear();
        vi.mocked(reportRoom).mockClear();
        calls = [];
        openRoom = vi.fn<OpenRoom>(async (_invite, _base, deps) => {
            deps.flushSoloSave();
            deps.session.install(makeGameState());
            return { heldByOthers: () => false, close: () => {} };
        });
        code = { openRoom, parseInvite: () => INVITE, roomsBaseUrl: () => BASE };
        loadRoomCode = vi.fn(async () => code);
        const record = (name: string) => () => { calls.push(`${name}:${entry.inRoom()}`); };
        roomDeps = {
            container: document.createElement('div'),
            session: { install: vi.fn(record('install')), uninstall: vi.fn(record('uninstall')) },
            tableEdits: {} as OpenRoomDeps['tableEdits'],
            renderer: {} as OpenRoomDeps['renderer'],
            flushSoloSave: vi.fn(record('flush')),
            requestFrame: () => () => {},
            fitView: vi.fn(),
            onRemoteChange: vi.fn(),
            onHeldByOthers: vi.fn(),
            onRefused: vi.fn(),
        };
        cancelSoloStarts = vi.fn(record('cancel'));
        ensureOwnPuzzle = vi.fn(record('own'));
        entry = createRoomEntry({ loadRoomCode, roomDeps, cancelSoloStarts, ensureOwnPuzzle });
    });

    it('opens the room the invite names', async () => {
        code.parseInvite = vi.fn(() => INVITE);

        expect(await entry.tryOpen(HASH)).toBe(true);

        expect(code.parseInvite).toHaveBeenCalledWith(HASH);
        expect(openRoom).toHaveBeenCalledWith(INVITE, BASE, expect.anything(), expect.any(AbortSignal));
    });

    it('refuses an invite it cannot read and stays in the room it is in', async () => {
        await entry.tryOpen(HASH);
        code.parseInvite = () => null;

        expect(await entry.tryOpen(HASH)).toBe(false);

        expect(showToast).toHaveBeenCalledExactlyOnceWith('Invalid invite link');
        expect(entry.inRoom()).toBe(true);
    });

    it.each([['a readable', INVITE], ['an unreadable', null]])('says so when the build has no room server address, given %s invite', async (_name, invite) => {
        code.roomsBaseUrl = () => null;
        code.parseInvite = () => invite;

        expect(await entry.tryOpen(HASH)).toBe(false);

        expect(showToast).toHaveBeenCalledExactlyOnceWith('This version cannot open rooms');
        expect(openRoom).not.toHaveBeenCalled();
    });

    it('says so when the room code does not load', async () => {
        loadRoomCode.mockRejectedValue(new Error('offline'));

        expect(await entry.tryOpen(HASH)).toBe(false);

        expect(showToast).toHaveBeenCalledExactlyOnceWith("Couldn't join the room");
        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('closed', 'code', new Error('offline'));
    });

    it("is in the room from the moment its game replaces the player's own until it closes", async () => {
        await entry.tryOpen(HASH);
        openRoom.mock.calls[0][2].onRoomClosed();

        expect(calls).toEqual(['cancel:false', 'flush:false', 'install:true', 'own:false']);
    });

    it('asks for the own puzzle after a refused join', async () => {
        openRoom.mockResolvedValue(null);

        expect(await entry.tryOpen(HASH)).toBe(true);

        expect(calls).toEqual(['cancel:false', 'own:false']);
    });

    it('cancels solo starts only for an invite it can act on', async () => {
        code.parseInvite = () => null;
        await entry.tryOpen(HASH);
        expect(cancelSoloStarts).not.toHaveBeenCalled();

        code.parseInvite = () => INVITE;
        await entry.tryOpen(HASH);
        expect(cancelSoloStarts).toHaveBeenCalledOnce();
        expect(cancelSoloStarts.mock.invocationCallOrder[0]).toBeLessThan(openRoom.mock.invocationCallOrder[0]);
    });

    it('counts a room that closed while opening as handled, since the own puzzle is already coming back', async () => {
        openRoom.mockImplementation(async (_invite, _base, deps) => {
            deps.session.install(makeGameState());
            deps.onRoomClosed();
            return null;
        });

        expect(await entry.tryOpen(HASH)).toBe(true);

        expect(ensureOwnPuzzle).toHaveBeenCalledOnce();
    });

    it('leaves the room for a solo game without announcing it', async () => {
        await entry.tryOpen(HASH);
        const signal = openRoom.mock.calls[0][3];

        expect(entry.leave()).toBe(true);

        expect(signal.aborted).toBe(true);
        expect(roomDeps.session.uninstall).toHaveBeenCalledOnce();
        expect(entry.inRoom()).toBe(false);
        expect(ensureOwnPuzzle).not.toHaveBeenCalled();
        expect(showToast).not.toHaveBeenCalled();
        expect(entry.leave()).toBe(false);
    });

    it('gives up a join in progress without touching the own puzzle', async () => {
        openRoom.mockImplementation((_invite, _base, _deps, signal) => new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve(null));
        }));
        const opening = entry.tryOpen(HASH);
        await vi.waitFor(() => expect(openRoom).toHaveBeenCalled());

        expect(entry.leave()).toBe(true);

        expect(await opening).toBe(true);
        expect(ensureOwnPuzzle).not.toHaveBeenCalled();
        expect(roomDeps.session.uninstall).not.toHaveBeenCalled();
    });

    it('drops an invite whose room code is still loading when a solo start comes after it', async () => {
        const opening = entry.tryOpen(HASH);

        expect(entry.leave()).toBe(true);

        expect(await opening).toBe(true);
        expect(openRoom).not.toHaveBeenCalled();
        expect(cancelSoloStarts).not.toHaveBeenCalled();
        expect(entry.leave()).toBe(false);
    });

    it('closes the current room before opening another', async () => {
        await entry.tryOpen(HASH);
        const first = openRoom.mock.calls[0][3];
        openRoom.mockImplementationOnce(async (_invite, _base, deps) => {
            expect(first.aborted).toBe(true);
            expect(entry.inRoom()).toBe(false);
            deps.session.install(makeGameState());
            return { heldByOthers: () => false, close: () => {} };
        });

        expect(await entry.tryOpen(HASH)).toBe(true);

        expect(entry.inRoom()).toBe(true);
        expect(ensureOwnPuzzle).not.toHaveBeenCalled();
    });

    it('brings the own puzzle back when the room it moved on to cannot be joined', async () => {
        await entry.tryOpen(HASH);
        openRoom.mockResolvedValueOnce(null);

        expect(await entry.tryOpen(HASH)).toBe(true);

        expect(ensureOwnPuzzle).toHaveBeenCalledOnce();
        expect(entry.inRoom()).toBe(false);
    });

    it('knows what other players hold only while it is in the room', async () => {
        openRoom.mockImplementation(async (_invite, _base, deps) => {
            deps.session.install(makeGameState());
            return { heldByOthers: (id) => id === 4, close: () => {} };
        });
        expect(entry.heldByOthers(4)).toBe(false);

        await entry.tryOpen(HASH);
        expect(entry.heldByOthers(4)).toBe(true);
        expect(entry.heldByOthers(5)).toBe(false);

        entry.leave();
        expect(entry.heldByOthers(4)).toBe(false);
    });

    it('forgets what other players held when the room closes', async () => {
        openRoom.mockImplementation(async (_invite, _base, deps) => {
            deps.session.install(makeGameState());
            return { heldByOthers: () => true, close: () => {} };
        });
        await entry.tryOpen(HASH);

        openRoom.mock.calls[0][2].onRoomClosed();

        expect(entry.heldByOthers(4)).toBe(false);
    });
});
