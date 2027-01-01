/**
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { OpenRoomDeps } from '../app/room-entry.js';
import { createNewGame } from '../game/index.js';
import { createTableEdits, type TableEdits } from '../interaction/table-edits.js';
import type { GameState } from '../model/types.js';
import { digestMateGraph } from '../rooms/mate-graph.js';
import { CLOSE, PING, PING_INTERVAL_MS, type CreateRequest, type ServerMessage, type WireGroup } from '../rooms/protocol.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { FakeFrames } from '../test-helpers/fake-frames.js';
import { FakeSocket } from '../test-helpers/fake-socket.js';
import { FakeTimers } from '../test-helpers/fake-timers.js';
import { MOVE_INTERVAL_MS } from './move-throttle.js';
import { reportRoom } from '../app/room-report.js';
import { openRoom } from './open-room.js';
import { PLAYER_COLORS } from './player-colors.js';
import { createRequestOf } from './room-game.js';

vi.mock('../ui/toast.js', () => ({ showToast: vi.fn() }));
vi.mock('../app/room-report.js', () => ({ reportRoom: vi.fn() }));

import { showToast } from '../ui/toast.js';

const INVITE = { room: '0123456789abcdef', key: '0123456789abcdef0123456789abcdef' };
const READY = JSON.stringify({ t: 'ready' });
const ME = 1;
const OTHER = 0;

describe('openRoom', () => {
    let request: CreateRequest;
    let socket: FakeSocket;
    let frames: FakeFrames;
    let timers: FakeTimers;
    let current: GameState | undefined;
    let renderer: FakeRenderer;
    let tableEdits: TableEdits;
    let calls: string[];
    let controller: AbortController;
    let onRemoteChange: Mock<OpenRoomDeps['onRemoteChange']>;
    let onHeldByOthers: Mock<OpenRoomDeps['onHeldByOthers']>;
    let onRefused: Mock<OpenRoomDeps['onRefused']>;
    let onRoomClosed: Mock<OpenRoomDeps['onRoomClosed']>;
    let onPlayers: Mock<OpenRoomDeps['onPlayers']>;
    let onGone: Mock<OpenRoomDeps['onGone']>;
    let deps: OpenRoomDeps;

    beforeEach(() => {
        vi.mocked(showToast).mockClear();
        vi.mocked(reportRoom).mockClear();
        const sender = createNewGame(
            'blank', { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 2, rows: 1 },
            { cutStyle: 'classic', seed: 20261230 },
        );
        request = createRequestOf(sender, sender.groups.map(({ id }) => id));
        socket = new FakeSocket();
        frames = new FakeFrames();
        timers = new FakeTimers();
        current = undefined;
        calls = [];
        controller = new AbortController();
        renderer = createFakeRenderer();
        renderer.renderState.mockImplementation(() => { calls.push('render'); });
        renderer.setGroupOrder.mockImplementation((order) => { calls.push(`order ${order.join()}`); });
        tableEdits = createTableEdits({ getState: () => current, renderer });
        onRemoteChange = vi.fn();
        onHeldByOthers = vi.fn();
        onRefused = vi.fn();
        onRoomClosed = vi.fn();
        onPlayers = vi.fn();
        onGone = vi.fn();
        deps = {
            container: document.createElement('div'),
            session: {
                install(state) {
                    calls.push('install');
                    current = state;
                },
                uninstall() {
                    calls.push('uninstall');
                    current = undefined;
                },
            },
            tableEdits,
            renderer,
            parkOwnPuzzle: () => { calls.push('park'); },
            requestFrame(run) {
                frames.requestFrame(() => run(frames.now()));
                return () => {};
            },
            fitView: () => { calls.push('fit'); },
            onRemoteChange,
            onHeldByOthers,
            onRefused,
            onRoomClosed,
            onPlayers,
            onGone,
        };
    });

    afterEach(() => {
        document.body.replaceChildren();
    });

    function join() {
        return openRoom(INVITE, new URL('https://rooms.example/'), deps, controller.signal, {
            createSocket: () => socket as unknown as WebSocket,
            timers,
            now: frames.now,
        });
    }

    function send(message: ServerMessage): void {
        socket.message(JSON.stringify(message));
    }

    function sendDefinition(overrides: { definition?: string; digest?: string } = {}): void {
        send({
            t: 'definition',
            definition: request.definition,
            digest: digestMateGraph(request.mates),
            ...overrides,
        });
    }

    function sendSnapshot(overrides: Partial<Extract<ServerMessage, { t: 'snapshot' }>> = {}): void {
        send({
            t: 'snapshot', acked: 0, groups: request.groups, order: [1, 0],
            holds: [], players: [OTHER, ME], you: ME, ...overrides,
        });
    }

    function joinedTable(): WireGroup[] {
        const [id, x, y, rotation] = request.groups[0];
        return [[id, x, y, rotation, [0, 1]]];
    }

    async function answerJoin(snapshot: Parameters<typeof sendSnapshot>[0] = {}): Promise<void> {
        await answerDefinition();
        sendSnapshot(snapshot);
    }

    async function answerDefinition(): Promise<void> {
        socket.open();
        sendDefinition();
        await vi.waitFor(() => expect(socket.sent).toEqual([READY]), { interval: 1 });
    }

    async function openedRoom(snapshot: Parameters<typeof sendSnapshot>[0] = {}) {
        const opening = join();
        await answerJoin(snapshot);
        const handle = await opening;
        expect(handle).not.toBeNull();
        return handle!;
    }

    function overlay(): Element | null {
        return document.querySelector('.loading-overlay');
    }

    function placedBy(by: number, id: number, x: number): ServerMessage {
        return { t: 'commit', by, groups: [[id, x, 5, 0]], merges: [], raised: [], released: [id] };
    }

    it("parks the own puzzle, then shows the room's table in the room's order", async () => {
        const opening = join();
        expect(overlay()).not.toBeNull();
        await answerJoin({ holds: [[1, OTHER]] });
        const handle = await opening;

        expect(calls).toEqual(['park', 'install', 'order 1,0', 'fit']);
        expect(current!.groups.map(({ id }) => id)).toEqual(request.groups.map(([id]) => id));
        expect(handle!.heldByOthers(1)).toBe(true);
        expect(handle!.heldByOthers(0)).toBe(false);
        expect(overlay()).toBeNull();
        expect(showToast).not.toHaveBeenCalled();
    });

    it('joins only after its own cut turned out to match', async () => {
        const opening = join();
        socket.open();
        expect(socket.sent).toEqual([]);

        sendDefinition();
        expect(socket.sent).toEqual([]);
        await vi.waitFor(() => expect(socket.sent).toEqual([READY]), { interval: 1 });
        expect(calls).toEqual([]);

        sendSnapshot();
        expect(await opening).not.toBeNull();
        expect(socket.sent).toEqual([READY]);
    });

    it.each([
        ['its cut differs', { digest: digestMateGraph([]) }],
        ['it cannot read the definition', { definition: 'nonsense' }],
    ])('never joins when %s', async (_name, overrides) => {
        const opening = join();
        socket.open();
        sendDefinition(overrides);

        expect(await opening).toBeNull();
        expect(socket.sent).toEqual([]);
        expect(socket.closed).toBe(true);
    });

    it('keeps the connection alive while the puzzle is built', async () => {
        const opening = join();
        socket.open();
        sendDefinition();

        timers.advance(PING_INTERVAL_MS);
        expect(socket.sent).toEqual([PING]);

        controller.abort();
        await opening;
    });

    it('marks a finished table as completed before showing it', async () => {
        const completedAtInstall: boolean[] = [];
        deps.session.install = (state) => { completedAtInstall.push(state.completed); };
        const opening = join();
        await answerJoin({ groups: joinedTable(), order: [0] });
        await opening;

        expect(completedAtInstall).toEqual([true]);
    });

    it.each([
        ['gone', CLOSE.gone, 'This room no longer exists'],
        ['full', CLOSE.full, 'The room is full'],
        ['update', CLOSE.update, 'Update the app to join this room'],
        ['closed today', CLOSE.closedToday, 'Rooms are closed for today'],
        ['unreachable', 1006, "Couldn't join the room"],
    ])('says why it could not join: %s', async (_name, code, toast) => {
        const opening = join();
        socket.closeWith(code);

        await expectRefused(opening, toast);
    });

    it.each([
        ['the cut differs', async () => sendDefinition({ digest: digestMateGraph([]) }), "This room's puzzle cannot be opened on this device"],
        ['the definition is unreadable', async () => sendDefinition({ definition: 'nonsense' }), "Couldn't join the room"],
        ['the table does not fit the puzzle', () => answerJoin({ groups: [request.groups[0]] }), "Couldn't join the room"],
        ['the connection ends while the puzzle is built', async () => {
            sendDefinition();
            socket.closeWith(CLOSE.gone);
        }, 'This room no longer exists'],
        ['the connection ends before the table arrives', async () => {
            await answerDefinition();
            socket.closeWith(CLOSE.gone);
        }, 'This room no longer exists'],
        ['the connection ends right after the table arrives', async () => {
            await answerDefinition();
            sendSnapshot();
            socket.closeWith(CLOSE.gone);
        }, 'This room no longer exists'],
    ])('refuses when %s', async (_name, answer, toast) => {
        const opening = join();
        await answer();

        await expectRefused(opening, toast);
    });

    it('can be canceled while it waits for the room', async () => {
        const opening = join();
        document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();

        await expectCanceled(opening);
    });

    it('can be canceled while the puzzle is built', async () => {
        const opening = join();
        sendDefinition();
        await Promise.resolve();
        document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();

        await expectCanceled(opening);
    });

    it('stops without a word when it is told to while joining', async () => {
        const opening = join();
        controller.abort();
        expect(overlay()).toBeNull();

        expect(await opening).toBeNull();
        expect(socket.closed).toBe(true);
        expect(calls).toEqual([]);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('gives the own puzzle back when the room cannot be shown', async () => {
        vi.spyOn(deps.session, 'install').mockImplementation(() => { throw new Error('render boom'); });
        const opening = join();
        await answerJoin();

        expect(await opening).toBeNull();
        expect(showToast).toHaveBeenCalledExactlyOnceWith("Couldn't join the room");
        expect(calls).toEqual(['park', 'uninstall']);
        expect(onRoomClosed).toHaveBeenCalledOnce();
        expect(overlay()).toBeNull();
        expect(socket.closed).toBe(true);
    });

    it('moves a group another player moved and passes the change on', async () => {
        await openedRoom();
        const state = current!;

        send(placedBy(OTHER, 1, 321));

        expect(state.groupsById.get(1)!.position).toEqual({ x: 321, y: 5 });
        expect(onRemoteChange).toHaveBeenCalledExactlyOnceWith(state, { merged: false });
    });

    it("sends the player's own changes to the room", async () => {
        await openedRoom();

        tableEdits.commit([0], () => {
            current!.groupsById.get(0)!.position = { x: 9, y: 9 };
            return [];
        });

        expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ t: 'commit', n: 1, groups: [[0, 9, 9, 0]] });
    });

    it('renders a new table before ordering it, and before passing the change on', async () => {
        await openedRoom();
        calls = [];
        onRemoteChange.mockImplementation(() => { calls.push('changed'); });

        sendSnapshot({ order: [0, 1] });

        expect(calls).toEqual(['render', 'order 0,1', 'changed']);
    });

    it('counts everyone in the room as it comes on screen and whenever that changes', async () => {
        await openedRoom();
        expect(onPlayers.mock.calls).toEqual([[2]]);

        send({ t: 'joined', color: 2 });
        send({ t: 'left', color: OTHER });
        send({ t: 'left', color: 2 });
        expect(onPlayers.mock.calls).toEqual([[2], [3], [2], [1]]);

        sendSnapshot({ players: [ME] });
        expect(onPlayers).toHaveBeenCalledTimes(4);
    });

    it('counts nobody when the room is not shown', async () => {
        const opening = join();
        await answerJoin({ groups: [request.groups[0]] });
        await opening;

        expect(onPlayers).not.toHaveBeenCalled();
    });

    it('says that the room is gone before the player reads it', async () => {
        const opening = join();
        socket.closeWith(CLOSE.gone);
        await opening;

        expect(onGone).toHaveBeenCalledOnce();
        expect(onGone.mock.invocationCallOrder[0])
            .toBeLessThan(vi.mocked(showToast).mock.invocationCallOrder[0]);
    });

    it.each([CLOSE.full, CLOSE.update, CLOSE.closedToday, 1006])(
        'does not take a refusal with code %i for a room that is gone',
        async (code) => {
            const opening = join();
            socket.closeWith(code);
            await opening;

            expect(onGone).not.toHaveBeenCalled();
        },
    );

    describe('pieces other players hold', () => {
        const heldCalls = () => renderer.setGroupHeld.mock.calls;

        it('are outlined in the color of their holder from the start, the own ones not', async () => {
            await openedRoom({ holds: [[0, ME], [1, OTHER]] });

            expect(heldCalls()).toEqual([[1, PLAYER_COLORS[OTHER]]]);
            expect(renderer.setGroupHeld.mock.invocationCallOrder[0])
                .toBeGreaterThan(renderer.setGroupOrder.mock.invocationCallOrder[0]);
            expect(onHeldByOthers.mock.calls).toEqual([[[1]]]);
        });

        it('are outlined when grabbed and cleared when released', async () => {
            await openedRoom();
            expect(heldCalls()).toEqual([]);

            send({ t: 'grab', by: OTHER, groups: [1], raised: [] });
            expect(heldCalls()).toEqual([[1, PLAYER_COLORS[OTHER]]]);
            expect(onHeldByOthers).toHaveBeenLastCalledWith([1]);

            send(placedBy(OTHER, 1, 321));
            expect(heldCalls().slice(1)).toEqual([[1, null]]);
        });

        it('are outlined again after a new table was rendered', async () => {
            await openedRoom({ holds: [[1, OTHER]] });
            calls = [];
            renderer.setGroupHeld.mockImplementation((id, color) => { calls.push(`held ${id} ${color}`); });

            sendSnapshot({ holds: [[1, OTHER]] });

            expect(calls).toEqual(['render', 'order 1,0', `held 1 ${PLAYER_COLORS[OTHER]}`]);
        });

        it('lose their outlines when the room is closed', async () => {
            const handle = await openedRoom({ holds: [[0, OTHER], [1, OTHER]] });
            renderer.setGroupHeld.mockClear();

            handle.close();

            expect(heldCalls()).toEqual([[0, null], [1, null]]);
        });

        it('are passed on when the room refuses them to the player', async () => {
            await openedRoom();
            tableEdits.hold([0], { raise: true });
            const sent = socket.sent.length;

            send({ t: 'ack', n: 1, skipped: [[0, 11, 12, 0]] });

            expect(onRefused.mock.calls).toEqual([[[0]]]);
            expect(current!.groupsById.get(0)!.position).toEqual({ x: 11, y: 12 });
            expect(socket.sent).toHaveLength(sent);
        });
    });

    describe('pieces another player moves', () => {
        const HALF = MOVE_INTERVAL_MS / 2;

        beforeEach(async () => {
            await openedRoom({ holds: [[0, OTHER], [1, OTHER]] });
            for (const id of [0, 1]) put(id, 0);
        });

        function put(id: number, x: number): void {
            current!.groupsById.get(id)!.position = { x, y: 0 };
        }

        function xOf(id: number): number {
            return current!.groupsById.get(id)!.position.x;
        }

        function move(...ids: number[]): void {
            send({ t: 'move', groups: ids.map((id) => [id, 100, 0, 0]) });
        }

        it('glide to where they are, all in one render per frame', () => {
            move(0, 1);
            expect([xOf(0), xOf(1)]).toEqual([0, 0]);
            calls = [];

            frames.advance(HALF);
            expect([xOf(0), xOf(1)]).toEqual([50, 50]);
            expect(calls).toEqual(['render']);

            frames.advance(HALF);
            expect([xOf(0), xOf(1)]).toEqual([100, 100]);
            expect(frames.size).toBe(0);
        });

        it('stay where they were put down', () => {
            move(1);
            frames.advance(HALF);

            send(placedBy(OTHER, 1, 321));
            expect(xOf(1)).toBe(321);
            frames.advance(HALF);

            expect(xOf(1)).toBe(321);
        });

        it('reach their exact place as soon as they are released, even when the release does not place them', () => {
            const seen: number[] = [];
            onRemoteChange.mockImplementation(() => { seen.push(xOf(1)); });
            move(1);
            frames.advance(HALF);

            send({ t: 'commit', by: OTHER, groups: [], merges: [], raised: [0], released: [0, 1] });

            expect(seen).toEqual([100]);
            expect(frames.size).toBe(1);
            frames.advance(HALF);
            expect(xOf(1)).toBe(100);
            expect(frames.size).toBe(0);
        });

        it('are shown at their exact place when their holder leaves without a release', () => {
            move(1);
            frames.advance(HALF);
            calls = [];
            renderer.renderState.mockImplementation(() => { calls.push(`render ${xOf(1)}`); });

            send({ t: 'left', color: OTHER });

            expect(calls).toEqual(['render 100']);
        });

        it('keep gliding while another group is released', () => {
            move(0, 1);
            frames.advance(HALF);

            send(placedBy(OTHER, 0, 321));
            expect(xOf(1)).toBe(50);
            frames.advance(HALF);

            expect([xOf(0), xOf(1)]).toEqual([321, 100]);
        });

        it('are forgotten when they are merged away', () => {
            move(0, 1);

            send({ t: 'commit', by: OTHER, groups: [[1, 5, 5, 0]], merges: [[0, 1]], raised: [], released: [0, 1] });
            frames.advance(HALF);

            expect(current!.groups.map(({ id }) => id)).toEqual([1]);
            expect(xOf(1)).toBe(5);
            expect(frames.size).toBe(0);
        });

        it('stay where a new table puts them', () => {
            move(0, 1);
            frames.advance(HALF);
            const [first, second] = request.groups;

            sendSnapshot({ holds: [[0, OTHER], [1, OTHER]] });
            frames.advance(HALF);

            expect([xOf(0), xOf(1)]).toEqual([first[1], second[1]]);
            expect(frames.size).toBe(0);
        });

        it("stay where the player's own change puts them", () => {
            move(1);
            frames.advance(HALF);

            tableEdits.move([1], () => put(1, 9));
            frames.advance(HALF);

            expect(xOf(1)).toBe(9);
        });

        it('stop when the player grabs them', () => {
            move(1);
            frames.advance(HALF);

            tableEdits.hold([1], { raise: false });
            frames.advance(HALF);

            expect(xOf(1)).toBe(50);
        });

        it('stay where the room says they are when it refuses them to the player', () => {
            tableEdits.hold([1], { raise: false });
            move(1);
            frames.advance(HALF);

            send({ t: 'ack', n: 1, skipped: [[1, 77, 0, 0]] });
            expect(xOf(1)).toBe(77);
            frames.advance(HALF);

            expect(xOf(1)).toBe(77);
        });

        it("stay where the player's accepted change puts them", () => {
            tableEdits.commit([1], () => {
                put(1, 9);
                return [];
            });
            move(1);
            frames.advance(HALF);

            send({ t: 'ack', n: 1, skipped: [] });
            expect(xOf(1)).toBe(9);
            frames.advance(HALF);

            expect(xOf(1)).toBe(9);
        });

        it.each([
            ['is left', () => controller.abort()],
            ['is lost', () => socket.closeWith(1006)],
        ])('stop when the room %s', (_how, end) => {
            const state = current!;
            move(1);
            frames.advance(HALF);
            const { x } = state.groupsById.get(1)!.position;
            end();
            calls = [];

            frames.advance(HALF);

            expect(state.groupsById.get(1)!.position.x).toBe(x);
            expect(calls).toEqual([]);
            expect(frames.size).toBe(0);
        });
    });

    it('leaves the room once when the connection ends, and ignores everything after that', async () => {
        const handle = await openedRoom();
        calls = [];

        socket.closeWith(1006);
        socket.closeWith(1006);
        send(placedBy(OTHER, 1, 321));
        handle.close();
        controller.abort();

        expect(calls).toEqual(['uninstall']);
        expect(onRoomClosed).toHaveBeenCalledOnce();
        expect(onRemoteChange).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledExactlyOnceWith('Lost the connection to the room');
    });

    it.each([
        ['the room is gone', async () => socket.closeWith(CLOSE.gone), 'gone'],
        ['the server cannot be reached', async () => socket.closeWith(1006), 'lost', 1006],
        ['a message cannot be read', async () => socket.message('not json'), 'unreadable'],
        ['the cut differs', async () => sendDefinition({ digest: digestMateGraph([]) }), 'cut-differs'],
        ['the definition is unreadable', async () => sendDefinition({ definition: 'nonsense' }), 'definition'],
        ['the table does not fit the puzzle', () => answerJoin({ groups: [request.groups[0]] }), 'snapshot'],
    ])('records why it could not join: %s', async (_name, happen, reason, detail?: number) => {
        const opening = join();
        await happen();
        await opening;

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('closed', reason, detail);
    });

    it.each([
        ['the connection is lost', () => socket.closeWith(1006), 'lost', 1006],
        ['the table cannot be brought back in step', () => sendSnapshot({ groups: [request.groups[0]] }), 'out-of-step snapshot'],
    ])('records why a room ended: %s', async (_name, happen, reason, detail?: number) => {
        await openedRoom();

        happen();

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('closed', reason, detail);
    });

    it('records the error when entering the room throws', async () => {
        const error = new Error('boom');
        deps.fitView = () => { throw error; };
        const opening = join();
        await answerJoin();
        await opening;

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('closed', 'error', error);
    });

    it('records nothing when the player leaves', async () => {
        const handle = await openedRoom();

        handle.close();

        expect(reportRoom).not.toHaveBeenCalled();
    });

    it('leaves the room when the table cannot be brought back in step', async () => {
        await openedRoom();

        sendSnapshot({ groups: [request.groups[0]] });

        expect(socket.closed).toBe(true);
        expect(onRoomClosed).toHaveBeenCalledOnce();
        expect(showToast).toHaveBeenCalledExactlyOnceWith('Lost the connection to the room');
    });

    it.each(['handle', 'signal'])('closes silently through the %s', async (way) => {
        const handle = await openedRoom();
        const state = current!;
        calls = [];

        if (way === 'handle') handle.close();
        else controller.abort();
        send(placedBy(OTHER, 1, 321));
        socket.closeWith(1006);
        const sent = socket.sent.length;
        tableEdits.commit([0]);

        expect(socket.closed).toBe(true);
        expect(socket.sent).toHaveLength(sent);
        expect(state.groupsById.get(1)!.position.x).not.toBe(321);
        expect(calls).toEqual([]);
        expect(onRoomClosed).not.toHaveBeenCalled();
        expect(showToast).not.toHaveBeenCalled();
    });

    async function expectCanceled(opening: Promise<unknown>): Promise<void> {
        expect(await opening).toBeNull();
        expect(showToast).not.toHaveBeenCalled();
        expect(overlay()).toBeNull();
        expect(socket.closed).toBe(true);
        expect(calls).toEqual([]);
        expect(onRoomClosed).not.toHaveBeenCalled();
    }

    async function expectRefused(opening: Promise<unknown>, toast: string): Promise<void> {
        expect(await opening).toBeNull();
        expect(showToast).toHaveBeenCalledExactlyOnceWith(toast);
        expect(overlay()).toBeNull();
        expect(socket.closed).toBe(true);
        expect(calls).toEqual([]);
        expect(onRoomClosed).not.toHaveBeenCalled();
    }
});
