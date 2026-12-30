/**
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { OpenRoomDeps } from '../app/room-entry.js';
import { createNewGame } from '../game/index.js';
import { createTableEdits, type TableEdits } from '../interaction/table-edits.js';
import type { GameState } from '../model/types.js';
import { digestMateGraph } from '../rooms/mate-graph.js';
import { CLOSE, type CreateRequest, type ServerMessage, type WireGroup } from '../rooms/protocol.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { FakeSocket } from '../test-helpers/fake-socket.js';
import { FakeTimers } from '../test-helpers/fake-timers.js';
import { openRoom } from './open-room.js';
import { PLAYER_COLORS } from './player-colors.js';
import { createRequestOf } from './room-game.js';

vi.mock('../ui/toast.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../ui/toast.js';

const INVITE = { room: '0123456789abcdef', key: '0123456789abcdef0123456789abcdef' };
const ME = 1;
const OTHER = 0;

describe('openRoom', () => {
    let request: CreateRequest;
    let socket: FakeSocket;
    let current: GameState | undefined;
    let renderer: FakeRenderer;
    let tableEdits: TableEdits;
    let calls: string[];
    let controller: AbortController;
    let onRemoteChange: Mock<OpenRoomDeps['onRemoteChange']>;
    let onHeldByOthers: Mock<OpenRoomDeps['onHeldByOthers']>;
    let onRefused: Mock<OpenRoomDeps['onRefused']>;
    let onRoomClosed: Mock<OpenRoomDeps['onRoomClosed']>;
    let deps: OpenRoomDeps;

    beforeEach(() => {
        vi.mocked(showToast).mockClear();
        const sender = createNewGame(
            'blank', { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 2, rows: 1 },
            { cutStyle: 'classic', seed: 20261230 },
        );
        request = createRequestOf(sender, sender.groups.map(({ id }) => id));
        socket = new FakeSocket();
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
            flushSoloSave: () => { calls.push('flush'); },
            fitView: () => { calls.push('fit'); },
            onRemoteChange,
            onHeldByOthers,
            onRefused,
            onRoomClosed,
        };
    });

    afterEach(() => {
        document.body.replaceChildren();
    });

    function join() {
        return openRoom(INVITE, new URL('https://rooms.example/'), deps, controller.signal, {
            createSocket: () => socket as unknown as WebSocket,
            timers: new FakeTimers(),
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

    async function openedRoom(snapshot: Parameters<typeof sendSnapshot>[0] = {}) {
        const opening = join();
        socket.open();
        sendDefinition();
        sendSnapshot(snapshot);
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

    it("keeps the solo save, then shows the room's table in the room's order", async () => {
        const opening = join();
        expect(overlay()).not.toBeNull();
        socket.open();
        sendDefinition();
        sendSnapshot({ holds: [[1, OTHER]] });
        const handle = await opening;

        expect(calls).toEqual(['flush', 'install', 'order 1,0', 'fit']);
        expect(current!.groups.map(({ id }) => id)).toEqual(request.groups.map(([id]) => id));
        expect(handle!.heldByOthers(1)).toBe(true);
        expect(handle!.heldByOthers(0)).toBe(false);
        expect(overlay()).toBeNull();
        expect(showToast).not.toHaveBeenCalled();
    });

    it('applies what other players did while the puzzle was being built', async () => {
        const opening = join();
        socket.open();
        sendDefinition();
        sendSnapshot();
        send(placedBy(OTHER, 0, 777));
        await opening;

        expect(current!.groupsById.get(0)!.position).toEqual({ x: 777, y: 5 });
        expect(onRemoteChange).toHaveBeenCalledOnce();
    });

    it('marks a finished table as completed before showing it', async () => {
        const completedAtInstall: boolean[] = [];
        deps.session.install = (state) => { completedAtInstall.push(state.completed); };
        const opening = join();
        sendDefinition();
        sendSnapshot({ groups: joinedTable(), order: [0] });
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
        ['the cut differs', () => sendDefinition({ digest: digestMateGraph([]) }), () => sendSnapshot(), "This room's puzzle cannot be opened on this device"],
        ['the definition is unreadable', () => sendDefinition({ definition: 'nonsense' }), () => sendSnapshot(), "Couldn't join the room"],
        ['the table does not fit the puzzle', () => sendDefinition(), () => sendSnapshot({ groups: [request.groups[0]] }), "Couldn't join the room"],
        ['the connection ends while the puzzle is built', () => sendDefinition(), () => {
            sendSnapshot();
            socket.closeWith(CLOSE.gone);
        }, 'This room no longer exists'],
    ])('refuses when %s', async (_name, first, second, toast) => {
        const opening = join();
        first();
        second();

        await expectRefused(opening, toast);
    });

    it('can be canceled while it waits for the room', async () => {
        const opening = join();
        document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();

        await expectRefused(opening, "Couldn't join the room");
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
        sendDefinition();
        sendSnapshot();

        expect(await opening).toBeNull();
        expect(calls).toEqual(['flush', 'uninstall']);
        expect(onRoomClosed).toHaveBeenCalledOnce();
        expect(overlay()).toBeNull();
        expect(socket.closed).toBe(true);
    });

    it('moves a group another player moved and passes the change on', async () => {
        await openedRoom();
        const state = current!;

        send(placedBy(OTHER, 1, 321));

        expect(state.groupsById.get(1)!.position).toEqual({ x: 321, y: 5 });
        expect(onRemoteChange).toHaveBeenCalledExactlyOnceWith(state, { merged: false, removedGroupIds: [] });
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

    async function expectRefused(opening: Promise<unknown>, toast: string): Promise<void> {
        expect(await opening).toBeNull();
        expect(showToast).toHaveBeenCalledExactlyOnceWith(toast);
        expect(overlay()).toBeNull();
        expect(socket.closed).toBe(true);
        expect(calls).toEqual([]);
        expect(onRoomClosed).not.toHaveBeenCalled();
    }
});
