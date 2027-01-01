/**
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest';
import { makeGameState } from '../test-helpers/fixtures.js';
import { reportRoom } from './room-report.js';
import {
    createRoomEntry, type CreateFailure, type CreateResult, type OpenRoom, type OpenRoomDeps, type RoomCode, type RoomEntry,
    type RoomEntryDeps, type RoomStatus,
} from './room-entry.js';
import { readRoomRecord, rememberRoom, markShowing, ROOM_RECORD_KEY } from './room-record.js';

vi.mock('../ui/toast.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../ui/toast.js';
import { hideLoadingOverlay, showLoadingOverlay } from '../ui/index.js';

const HASH = '#r=0123456789abcdef.0123456789abcdef0123456789abcdef';
const INVITE = { room: '0123456789abcdef', key: '0123456789abcdef0123456789abcdef' };
const OTHER_INVITE = { room: 'fedcba9876543210', key: 'fedcba9876543210fedcba9876543210' };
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
    let ownTable: Mock<RoomEntryDeps['ownTable']>;
    let ownPuzzleMoved: Mock<RoomEntryDeps['ownPuzzleMoved']>;
    let keepRoomPuzzle: Mock<() => boolean>;
    let entry: RoomEntry;

    beforeEach(() => {
        localStorage.clear();
        vi.mocked(showToast).mockClear();
        vi.mocked(reportRoom).mockClear();
        calls = [];
        openRoom = vi.fn<OpenRoom>(async (_invite, _base, deps) => {
            deps.parkOwnPuzzle();
            deps.session.install(makeGameState());
            return { heldByOthers: () => false, close: () => {} };
        });
        code = { openRoom, parseInvite: () => INVITE, createRoom: vi.fn(async () => ({ invite: INVITE })) };
        loadRoomCode = vi.fn(async () => code);
        const record = (name: string) => () => { calls.push(`${name}:${entry.inRoom()}`); };
        roomDeps = {
            container: document.createElement('div'),
            session: { install: vi.fn(record('install')), uninstall: vi.fn(record('uninstall')) },
            tableEdits: {} as OpenRoomDeps['tableEdits'],
            renderer: {} as OpenRoomDeps['renderer'],
            parkOwnPuzzle: vi.fn(record('park')),
            requestFrame: () => () => {},
            fitView: vi.fn(),
            onRemoteChange: vi.fn(),
            onHeldByOthers: vi.fn(),
            onRefused: vi.fn(),
        };
        cancelSoloStarts = vi.fn(record('cancel'));
        ensureOwnPuzzle = vi.fn(record('own'));
        ownTable = vi.fn(() => ({ state: makeGameState(), order: [] }));
        ownPuzzleMoved = vi.fn(record('moved'));
        keepRoomPuzzle = vi.fn(() => {
            record('keep')();
            return true;
        });
        entry = createEntry(BASE);
    });

    afterEach(() => {
        hideLoadingOverlay();
    });

    function createEntry(base: URL | null): RoomEntry {
        return createRoomEntry({
            base, loadRoomCode, roomDeps, cancelSoloStarts, ensureOwnPuzzle, ownTable, ownPuzzleMoved, keepRoomPuzzle,
        });
    }

    function overlayText(): string | null {
        return document.querySelector('.loading-overlay__text')?.textContent ?? null;
    }

    function cancel(): void {
        document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();
    }

    function joinedDeps(): OpenRoomDeps {
        return openRoom.mock.calls.at(-1)![2];
    }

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
        expect(overlayText()).toBeNull();
    });

    it('says so when the build has no room server address, without loading the room code', async () => {
        entry = createEntry(null);

        expect(await entry.tryOpen(HASH)).toBe(false);

        expect(showToast).toHaveBeenCalledExactlyOnceWith('This version cannot open rooms');
        expect(loadRoomCode).not.toHaveBeenCalled();
    });

    it('says so when the room code does not load', async () => {
        loadRoomCode.mockRejectedValue(new Error('offline'));

        expect(await entry.tryOpen(HASH)).toBe(false);

        expect(showToast).toHaveBeenCalledExactlyOnceWith("Couldn't join the room");
        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('closed', 'code', new Error('offline'));
        expect(overlayText()).toBeNull();
    });

    it("is in the room from the moment its game replaces the player's own until it closes", async () => {
        await entry.tryOpen(HASH);
        openRoom.mock.calls[0][2].onRoomClosed();

        expect(calls).toEqual(['cancel:false', 'park:false', 'install:true', 'own:false']);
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

        expect(entry.showOwn()).toBe(true);

        expect(signal.aborted).toBe(true);
        expect(roomDeps.session.uninstall).toHaveBeenCalledOnce();
        expect(entry.inRoom()).toBe(false);
        expect(ensureOwnPuzzle).not.toHaveBeenCalled();
        expect(showToast).not.toHaveBeenCalled();
        expect(entry.showOwn()).toBe(false);
    });

    it('gives up a join in progress without touching the own puzzle', async () => {
        openRoom.mockImplementation((_invite, _base, _deps, signal) => new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve(null));
        }));
        const opening = entry.tryOpen(HASH);
        await vi.waitFor(() => expect(openRoom).toHaveBeenCalled());

        expect(entry.showOwn()).toBe(true);

        expect(await opening).toBe(true);
        expect(ensureOwnPuzzle).not.toHaveBeenCalled();
        expect(roomDeps.session.uninstall).not.toHaveBeenCalled();
    });

    it('drops an invite whose room code is still loading when a solo start comes after it', async () => {
        const opening = entry.tryOpen(HASH);

        expect(entry.showOwn()).toBe(true);

        expect(await opening).toBe(true);
        expect(openRoom).not.toHaveBeenCalled();
        expect(cancelSoloStarts).not.toHaveBeenCalled();
        expect(entry.showOwn()).toBe(false);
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

        entry.showOwn();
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

    describe('the record of the room', () => {
        it('is written once the room is on screen, not before', async () => {
            openRoom.mockImplementation(async (_invite, _base, deps) => {
                deps.session.install(makeGameState());
                expect(readRoomRecord()).toBeNull();
                return { heldByOthers: () => false, close: () => {} };
            });

            await entry.tryOpen(HASH);

            expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'room' });
        });

        it('says so when it cannot be written for a room that was joined', async () => {
            const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
            onTestFinished(() => full.mockRestore());

            expect(await entry.tryOpen(HASH)).toBe(true);

            expect(entry.inRoom()).toBe(true);
            expect(showToast).toHaveBeenCalledExactlyOnceWith("The room can't be remembered on this device");
        });

        it('is not written by a refused join', async () => {
            openRoom.mockResolvedValue(null);

            await entry.tryOpen(HASH);

            expect(readRoomRecord()).toBeNull();
        });

        it('is not written for a room that closed while it was coming on screen', async () => {
            openRoom.mockImplementation(async (_invite, _base, deps) => {
                deps.session.install(makeGameState());
                deps.onRoomClosed();
                return { heldByOthers: () => false, close: () => {} };
            });

            await entry.tryOpen(HASH);

            expect(readRoomRecord()).toBeNull();
        });

        it.each([
            ['removed when that room is gone', INVITE, null],
            ['kept when another room is gone', OTHER_INVITE, { invite: OTHER_INVITE, showing: 'room' }],
        ])('is %s', async (_name, remembered, expected) => {
            rememberRoom(remembered);
            openRoom.mockImplementation(async (_invite, _base, deps) => {
                deps.onGone();
                return null;
            });

            await entry.tryOpen(HASH);

            expect(readRoomRecord()).toEqual(expected);
        });

        it('is kept when the connection is lost', async () => {
            await entry.tryOpen(HASH);

            joinedDeps().onRoomClosed();

            expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'room' });
        });
    });

    describe('resume', () => {
        it('opens the remembered room and shows it again after a reload', async () => {
            rememberRoom(OTHER_INVITE);
            markShowing('own', null);

            expect(await entry.resume()).toBe(true);

            expect(openRoom).toHaveBeenCalledWith(OTHER_INVITE, BASE, expect.anything(), expect.any(AbortSignal));
            expect(readRoomRecord()).toEqual({ invite: OTHER_INVITE, showing: 'room' });
        });

        it('has nothing to open without a record', async () => {
            expect(await entry.resume()).toBe(false);

            expect(loadRoomCode).not.toHaveBeenCalled();
        });

        it('says so when the room code does not load', async () => {
            rememberRoom(INVITE);
            loadRoomCode.mockRejectedValue(new Error('offline'));

            expect(await entry.resume()).toBe(false);

            expect(showToast).toHaveBeenCalledExactlyOnceWith("Couldn't join the room");
            expect(reportRoom).toHaveBeenCalledExactlyOnceWith('closed', 'code', new Error('offline'));
            expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'room' });
        });
    });

    describe('resume while the room code loads', () => {
        let finishLoading: () => void;

        beforeEach(() => {
            rememberRoom(INVITE);
            loadRoomCode.mockImplementation(() => new Promise((resolve) => {
                finishLoading = () => resolve(code);
            }));
        });

        it('does not open a room that was left meanwhile', async () => {
            const resuming = entry.resume();

            entry.leaveRoom({ keepCopy: false });
            finishLoading();

            expect(await resuming).toBe(false);
            expect(openRoom).not.toHaveBeenCalled();
            expect(readRoomRecord()).toBeNull();
            expect(showToast).not.toHaveBeenCalled();
            expect(overlayText()).toBeNull();
        });

        it('can be canceled at boot, and then opens no room even once the code arrives', async () => {
            const resuming = entry.resumeAtBoot();
            expect(overlayText()).toBe('Building puzzle…');

            cancel();

            expect(await resuming).toBe(false);
            expect(overlayText()).toBeNull();
            finishLoading();
            await Promise.resolve();
            expect(openRoom).not.toHaveBeenCalled();
            expect(calls).toEqual([]);
            expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'room' });
            expect(showToast).not.toHaveBeenCalled();
        });

        it('cancels every room that is waiting for the code', async () => {
            const invited = entry.tryOpen(HASH);
            const resuming = entry.resume();

            cancel();

            expect(await invited).toBe(false);
            expect(await resuming).toBe(false);
            expect(overlayText()).toBeNull();
        });

        it('opens the room that took its place meanwhile', async () => {
            const resuming = entry.resume();

            rememberRoom(OTHER_INVITE);
            finishLoading();

            expect(await resuming).toBe(true);
            expect(openRoom).toHaveBeenCalledExactlyOnceWith(OTHER_INVITE, BASE, expect.anything(), expect.any(AbortSignal));
            expect(readRoomRecord()).toEqual({ invite: OTHER_INVITE, showing: 'room' });
        });
    });

    describe('opening while the loading overlay is in use', () => {
        it("leaves another operation's overlay and Cancel alone when the invite cannot be read", async () => {
            const cancelOther = vi.fn();
            showLoadingOverlay('Loading shared puzzle…', { onCancel: cancelOther });
            code.parseInvite = () => null;

            const opening = entry.tryOpen(HASH);
            expect(overlayText()).toBe('Loading shared puzzle…');
            expect(await opening).toBe(false);

            expect(overlayText()).toBe('Loading shared puzzle…');
            cancel();
            expect(cancelOther).toHaveBeenCalledOnce();
        });

        it('keeps the Cancel of a room being created, so that it still stops the create', async () => {
            let answer!: (result: CreateResult) => void;
            vi.mocked(code.createRoom).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
            code.parseInvite = () => null;
            const creating = entry.create();
            await vi.waitFor(() => expect(code.createRoom).toHaveBeenCalled());

            expect(await entry.tryOpen(HASH)).toBe(false);
            expect(overlayText()).toBe('Creating room…');
            cancel();
            answer({ invite: INVITE });

            expect(await creating).toBeNull();
            expect(openRoom).not.toHaveBeenCalled();
            expect(overlayText()).toBeNull();
        });

        it('keeps its own overlay until the last room waiting for the code has an answer', async () => {
            let finishLoading!: () => void;
            loadRoomCode
                .mockRejectedValueOnce(new Error('offline'))
                .mockImplementationOnce(() => new Promise((resolve) => { finishLoading = () => resolve(code); }));
            code.parseInvite = () => null;
            const first = entry.tryOpen(HASH);
            const second = entry.tryOpen(HASH);

            expect(await first).toBe(false);
            expect(overlayText()).toBe('Building puzzle…');
            finishLoading();

            expect(await second).toBe(false);
            expect(overlayText()).toBeNull();
        });
    });

    describe('resumeAtBoot', () => {
        it.each([
            ['there is no record', () => {}, BASE],
            ['the own puzzle was on screen', () => {
                rememberRoom(INVITE);
                markShowing('own', null);
            }, BASE],
            ['the build has no room server address', () => { rememberRoom(INVITE); }, null],
        ])('loads nothing when %s', async (_name, prepare, base) => {
            prepare();
            entry = createEntry(base);

            expect(await entry.resumeAtBoot()).toBe(false);

            expect(loadRoomCode).not.toHaveBeenCalled();
            expect(showToast).not.toHaveBeenCalled();
        });

        it('opens the remembered room when it was on screen', async () => {
            rememberRoom(OTHER_INVITE);

            expect(await entry.resumeAtBoot()).toBe(true);

            expect(openRoom).toHaveBeenCalledWith(OTHER_INVITE, BASE, expect.anything(), expect.any(AbortSignal));
        });
    });

    describe('create', () => {
        function expectOwnPuzzleKept(): void {
            expect(ownPuzzleMoved).not.toHaveBeenCalled();
            expect(readRoomRecord()).toBeNull();
        }

        it("shares the player's table, then joins the new room in the view the player has", async () => {
            const table = { state: makeGameState(), order: [2, 1] };
            ownTable.mockReturnValue(table);
            const events: string[] = [];
            vi.mocked(code.createRoom).mockImplementation(async () => {
                events.push(`create ${overlayText()}`);
                return { invite: INVITE };
            });
            openRoom.mockImplementation(async (_invite, _base, deps) => {
                events.push(`open ${readRoomRecord() !== null}`);
                deps.session.install(table.state);
                deps.fitView(table.state);
                return { heldByOthers: () => false, close: () => {} };
            });
            ownPuzzleMoved.mockImplementation(() => { events.push(`moved ${readRoomRecord() !== null}`); });

            expect(await entry.create()).toEqual(INVITE);

            expect(events).toEqual(['create Creating room…', 'open false', 'moved true']);
            expect(ownPuzzleMoved).toHaveBeenCalledExactlyOnceWith(table.state);
            expect(code.createRoom).toHaveBeenCalledExactlyOnceWith(table.state, table.order, BASE, expect.any(AbortSignal));
            expect(openRoom).toHaveBeenCalledWith(INVITE, BASE, expect.anything(), expect.any(AbortSignal));
            expect(readRoomRecord()).toEqual({ invite: INVITE, showing: 'room' });
            expect(roomDeps.fitView).not.toHaveBeenCalled();
        });

        it.each<[string, () => void]>([
            ['there is no table to share', () => { ownTable.mockReturnValue(null); }],
            ['the build has no room server address', () => { entry = createEntry(null); }],
        ])('does nothing when %s', async (_name, prepare) => {
            prepare();

            expect(await entry.create()).toBeNull();

            expect(loadRoomCode).not.toHaveBeenCalled();
            expect(overlayText()).toBeNull();
            expect(showToast).not.toHaveBeenCalled();
        });

        it.each<[CreateFailure, string]>([
            ['unreachable', "Couldn't reach the room server"],
            ['closed-today', 'No more rooms can be created today'],
            ['too-many', 'Too many rooms were created from here. Try again in a few minutes.'],
            ['update', 'Update the app to create a room'],
            ['refused', "This puzzle can't be shared"],
            ['unknown', "Couldn't create the room"],
        ])('says why there is no room: %s', async (failed, toast) => {
            vi.mocked(code.createRoom).mockResolvedValue({ failed });

            expect(await entry.create()).toBeNull();

            expect(showToast).toHaveBeenCalledExactlyOnceWith(toast);
            expect(overlayText()).toBeNull();
            expect(openRoom).not.toHaveBeenCalled();
            expectOwnPuzzleKept();
        });

        it('says so when the room code does not load', async () => {
            loadRoomCode.mockRejectedValue(new Error('offline'));

            expect(await entry.create()).toBeNull();

            expect(showToast).toHaveBeenCalledExactlyOnceWith("Couldn't create the room");
            expect(reportRoom).toHaveBeenCalledExactlyOnceWith('failed', 'create', new Error('offline'));
            expect(overlayText()).toBeNull();
            expectOwnPuzzleKept();
        });

        it("keeps the player's puzzle when the new room cannot be joined", async () => {
            openRoom.mockResolvedValue(null);

            expect(await entry.create()).toBeNull();

            expect(ensureOwnPuzzle).toHaveBeenCalledOnce();
            expectOwnPuzzleKept();
        });

        it("keeps the player's puzzle when the new room closes as it comes on screen", async () => {
            openRoom.mockImplementation(async (_invite, _base, deps) => {
                deps.session.install(makeGameState());
                deps.onRoomClosed();
                return null;
            });

            expect(await entry.create()).toBeNull();

            expect(ensureOwnPuzzle).toHaveBeenCalledOnce();
            expectOwnPuzzleKept();
        });

        it("keeps the player's puzzle when the room cannot be remembered", async () => {
            const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
            onTestFinished(() => full.mockRestore());

            expect(await entry.create()).toBeNull();

            expect(entry.inRoom()).toBe(true);
            expectOwnPuzzleKept();
            expect(showToast).toHaveBeenCalledExactlyOnceWith("The room can't be remembered on this device");
        });

        it.each<[string, () => unknown, number]>([
            ['a solo start', () => entry.showOwn(), 0],
            ['an invite', () => entry.tryOpen(HASH), 1],
        ])('gives way to %s that comes while the room is being created', async (_name, interrupt, opened) => {
            let answer = (): void => {};
            vi.mocked(code.createRoom).mockImplementation(() => new Promise((resolve) => {
                answer = () => resolve({ invite: OTHER_INVITE });
            }));
            const creating = entry.create();
            await vi.waitFor(() => expect(code.createRoom).toHaveBeenCalled());

            await interrupt();
            expect(overlayText()).toBeNull();
            answer();

            expect(await creating).toBeNull();
            expect(openRoom).toHaveBeenCalledTimes(opened);
            expect(ownPuzzleMoved).not.toHaveBeenCalled();
            expect(readRoomRecord()?.invite).not.toEqual(OTHER_INVITE);
        });
    });

    describe('canceling a create', () => {
        let arrive: () => void;

        async function expectNothingHappened(creating: Promise<unknown>): Promise<void> {
            expect(overlayText()).toBeNull();
            arrive();

            expect(await creating).toBeNull();
            expect(openRoom).not.toHaveBeenCalled();
            expect(calls).toEqual([]);
            expect(readRoomRecord()).toBeNull();
            expect(showToast).not.toHaveBeenCalled();
            expect(overlayText()).toBeNull();
        }

        it('works while the room code loads, and then asks for no room', async () => {
            loadRoomCode.mockImplementation(() => new Promise((resolve) => {
                arrive = () => resolve(code);
            }));
            const creating = entry.create();

            cancel();

            await expectNothingHappened(creating);
            expect(code.createRoom).not.toHaveBeenCalled();
        });

        it.each<[string, CreateResult]>([
            ['a room', { invite: INVITE }],
            ['a refusal', { failed: 'unreachable' }],
        ])('works while the server has yet to answer with %s', async (_name, answer) => {
            vi.mocked(code.createRoom).mockImplementation(() => new Promise((resolve) => {
                arrive = () => resolve(answer);
            }));
            const creating = entry.create();
            await vi.waitFor(() => expect(code.createRoom).toHaveBeenCalled());

            cancel();

            await expectNothingHappened(creating);
        });

        it('stops the request for the room', async () => {
            vi.mocked(code.createRoom).mockImplementation((_state, _order, _base, signal) => new Promise((resolve) => {
                signal.addEventListener('abort', () => resolve(null));
            }));
            const creating = entry.create();
            await vi.waitFor(() => expect(code.createRoom).toHaveBeenCalled());

            cancel();

            expect(await creating).toBeNull();
            expect(showToast).not.toHaveBeenCalled();
        });
    });

    describe('showOwn', () => {
        const OWN = { invite: INVITE, showing: 'own' };

        it('remembers that the own puzzle is on screen', async () => {
            await entry.tryOpen(HASH);

            entry.showOwn();

            expect(readRoomRecord()).toEqual(OWN);
        });

        it('leaves the record of a room another tab went to alone', async () => {
            await entry.tryOpen(HASH);
            rememberRoom(OTHER_INVITE);

            entry.showOwn();

            expect(readRoomRecord()).toEqual({ invite: OTHER_INVITE, showing: 'room' });
        });

        it('marks the record of a room that is not on screen', () => {
            rememberRoom(INVITE);

            expect(entry.showOwn()).toBe(false);

            expect(readRoomRecord()).toEqual(OWN);
        });
    });

    describe('leaveRoom', () => {
        it('forgets the room and goes back to the own puzzle', async () => {
            await entry.tryOpen(HASH);
            calls = [];

            entry.leaveRoom({ keepCopy: false });

            expect(readRoomRecord()).toBeNull();
            expect(calls).toEqual(['uninstall:false', 'own:false']);
            expect(openRoom.mock.calls[0][3].aborted).toBe(true);
        });

        it("keeps the room's puzzle on screen for a copy", async () => {
            await entry.tryOpen(HASH);
            calls = [];

            entry.leaveRoom({ keepCopy: true });

            expect(readRoomRecord()).toBeNull();
            expect(calls).toEqual(['keep:false']);
            expect(openRoom.mock.calls[0][3].aborted).toBe(true);
        });

        it('still remembers the room when the copy could not be saved', async () => {
            await entry.tryOpen(HASH);
            const stored = localStorage.getItem(ROOM_RECORD_KEY);
            keepRoomPuzzle.mockReturnValue(false);

            entry.leaveRoom({ keepCopy: true });

            expect(stored).not.toBeNull();
            expect(localStorage.getItem(ROOM_RECORD_KEY)).toBe(stored);
            expect(entry.status()).toEqual({ kind: 'remembered' });
            expect(openRoom.mock.calls[0][3].aborted).toBe(true);
            expect(roomDeps.session.uninstall).not.toHaveBeenCalled();
            expect(ensureOwnPuzzle).not.toHaveBeenCalled();
        });

        it.each([true, false])('only forgets a room that is not on screen (copy: %s)', (keepCopy) => {
            rememberRoom(INVITE);

            entry.leaveRoom({ keepCopy });

            expect(readRoomRecord()).toBeNull();
            expect(calls).toEqual([]);
        });

        it('leaves the record of a room another tab went to alone', async () => {
            await entry.tryOpen(HASH);
            rememberRoom(OTHER_INVITE);

            entry.leaveRoom({ keepCopy: false });

            expect(readRoomRecord()).toEqual({ invite: OTHER_INVITE, showing: 'room' });
            expect(entry.inRoom()).toBe(false);
        });
    });

    it("names the room on screen, else the remembered one, in the player's invite", async () => {
        expect(entry.invite()).toBeNull();

        rememberRoom(OTHER_INVITE);
        expect(entry.invite()).toEqual(OTHER_INVITE);

        await entry.tryOpen(HASH);
        rememberRoom(OTHER_INVITE);
        expect(entry.invite()).toEqual(INVITE);
    });

    it('tells listeners how the player stands to the room through its whole life', async () => {
        openRoom.mockImplementation(async (_invite, _base, deps) => {
            deps.session.install(makeGameState());
            deps.onPlayers(2);
            return { heldByOthers: () => false, close: () => {} };
        });
        let seen: RoomStatus[] = [];
        entry.onChange(() => { seen.push(entry.status()); });
        const lastSeen = (): RoomStatus | undefined => {
            const last = seen.at(-1);
            seen = [];
            return last;
        };
        expect(entry.status()).toEqual({ kind: 'none' });

        await entry.tryOpen(HASH);
        expect(lastSeen()).toEqual({ kind: 'in-room', players: 2 });

        joinedDeps().onPlayers(3);
        expect(lastSeen()).toEqual({ kind: 'in-room', players: 3 });

        entry.showOwn();
        expect(lastSeen()).toEqual({ kind: 'remembered' });

        await entry.resume();
        expect(lastSeen()).toEqual({ kind: 'in-room', players: 2 });

        joinedDeps().onRoomClosed();
        expect(lastSeen()).toEqual({ kind: 'remembered' });

        await entry.resume();
        seen = [];
        entry.leaveRoom({ keepCopy: false });
        expect(lastSeen()).toEqual({ kind: 'none' });
    });

    it('leaves the record alone in a build without a room server address', () => {
        rememberRoom(INVITE);
        const stored = localStorage.getItem(ROOM_RECORD_KEY);
        entry = createEntry(null);

        expect(entry.showOwn()).toBe(false);
        entry.leaveRoom({ keepCopy: false });

        expect(entry.invite()).toBeNull();
        expect(entry.status()).toEqual({ kind: 'none' });
        expect(localStorage.getItem(ROOM_RECORD_KEY)).toBe(stored);
    });

    it('sees a record another tab removed', () => {
        rememberRoom(INVITE);
        expect(entry.status()).toEqual({ kind: 'remembered' });

        localStorage.removeItem(ROOM_RECORD_KEY);

        expect(entry.status()).toEqual({ kind: 'none' });
    });
});
