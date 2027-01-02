import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';
import { absorbGroup } from '../game/absorb-group.js';
import { createNewGame } from '../game/index.js';
import { createTableEdits, type TableEdits } from '../interaction/table-edits.js';
import { getBorderEdges, getWorldPosition } from '../model/helpers.js';
import type { GameState } from '../model/types.js';
import type { CreateResult } from '../app/room-entry.js';
import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite, type ServerMessage } from '../rooms/protocol.js';
import { createFakeRenderer } from '../test-helpers/fake-renderer.js';
import { openRoomConnection, type RoomConnection } from './connection.js';
import { createRoom } from './create-room.js';
import { applyRoomTable, buildRoomGame } from './room-game.js';
import { startGlidingSync } from './gliding-sync.js';
import type { RoomSync } from './room-sync.js';

const ORIGIN = 'http://localhost:5173';
const VIEWPORT = { width: 800, height: 600 };
const WAIT = { timeout: 8_000, interval: 10 };
const TEST_TIMEOUT_MS = 30_000;

type SocketWithHeaders = new (url: string, options: { headers: Record<string, string> }) => WebSocket;
type Incoming<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

interface Player {
    state: GameState;
    edits: TableEdits;
    sync: RoomSync;
    connection: RoomConnection;
    refused: number[][];
    players: number[];
}

describe('players in a room on a real room server', { timeout: TEST_TIMEOUT_MS }, () => {
    let server: ReturnType<typeof createTestHarness>;
    let base: URL;
    let invite: RoomInvite;
    let connections: RoomConnection[] = [];
    let ends: string[] = [];

    beforeAll(async () => {
        server = createTestHarness({
            workers: [{ configPath: 'wrangler.rooms.jsonc', vars: { ROOM_JURISDICTION: 'none' } }],
        });
        base = new URL((await server.listen()).url);
    }, TEST_TIMEOUT_MS);

    afterAll(async () => {
        await server.close();
    });

    beforeEach(async () => {
        const state = newPuzzle();
        const created = await createAsBrowser(state, state.groups.map(({ id }) => id));
        expect(created).toEqual({
            invite: {
                room: expect.stringMatching(ROOM_ID_PATTERN),
                key: expect.stringMatching(ROOM_KEY_PATTERN),
            },
        });
        invite = (created as { invite: RoomInvite }).invite;
    });

    afterEach(() => {
        for (const connection of connections) connection.close();
        connections = [];
        const seen = ends;
        ends = [];
        expect(seen).toEqual([]);
    });

    it('keeps two tables equal through a hold, a refused grab, a merge and a player leaving', async () => {
        const a = await join();
        const b = await join();
        expect(tableOf(b)).toEqual(tableOf(a));

        a.edits.hold([1], { raise: true });
        await vi.waitFor(() => expect(b.sync.heldByOthers(1)).toBe(true), WAIT);
        expect(a.sync.heldByOthers(1)).toBe(false);
        expect(tableOf(b)).toEqual(tableOf(a));

        const before = tableOf(b);
        b.edits.hold([1], { raise: true });
        b.edits.move([1], () => place(b, 1, 900, 900));
        await vi.waitFor(() => expect(b.refused).toEqual([[1]]), WAIT);
        expect(tableOf(b)).toEqual(before);
        expect(b.sync.heldByOthers(1)).toBe(true);

        a.edits.move([1], () => place(a, 1, 210.5, -33.25));
        await vi.waitFor(() => expect(tableOf(b)).toEqual(tableOf(a)), WAIT);
        expect(b.state.groupsById.get(1)!.position).toEqual({ x: 210.5, y: -33.25 });

        const mate = mateOf(a, 1);
        merge(a, 1, mate);
        await vi.waitFor(() => expect(b.state.groupsById.has(1)).toBe(false), WAIT);
        expect([...b.state.groupsById.get(mate)!.pieces.keys()].sort(ascending)).toEqual([1, mate].sort(ascending));
        expect(tableOf(b)).toEqual(tableOf(a));
        expect(b.sync.heldByOthers(mate)).toBe(false);

        a.edits.hold([mate], { raise: true });
        await vi.waitFor(() => expect(b.sync.heldByOthers(mate)).toBe(true), WAIT);
        a.connection.close();
        await vi.waitFor(() => expect(b.sync.heldByOthers(mate)).toBe(false), WAIT);
        expect(tableOf(b)).toEqual(tableOf(a));
    });

    it('counts every connected player, the player included', async () => {
        const a = await join();
        expect(a.players).toEqual([1]);

        const b = await join();
        expect(b.players).toEqual([2]);
        await vi.waitFor(() => expect(a.players).toEqual([1, 2]), WAIT);

        b.connection.close();
        await vi.waitFor(() => expect(a.players).toEqual([1, 2, 1]), WAIT);
    });

    it.each([
        ['a lower id into a higher', 1, 2],
        ['a higher id into a lower', 2, 1],
    ])('shows a late joiner every piece where it is after a merge of %s', async (_name, from, into) => {
        const a = await join();
        const b = await join();
        a.edits.commit([from, into], () => {
            place(a, into, 320.5, 140.25, 90);
            return absorb(a, from, into);
        });
        await vi.waitFor(() => expect(b.state.groupsById.has(from)).toBe(false), WAIT);

        const late = await join();

        expect([...late.state.groupsById.get(into)!.pieces.keys()].sort(ascending)).toEqual([1, 2]);
        expect(tableOf(late)).toEqual(tableOf(a));
        expectSamePieces(late, a);
        expectSamePieces(b, a);

        const next = getBorderEdges(late.state.groupsById.get(into)!, late.state)[0].mateGroup.id;
        merge(late, into, next);
        await vi.waitFor(() => expect(a.state.groupsById.has(into)).toBe(false), WAIT);
        await vi.waitFor(() => expect(b.state.groupsById.has(into)).toBe(false), WAIT);
        expectSamePieces(late, a);
        expectSamePieces(late, b);
    });

    it('is told a table the server will not take was refused', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const state = newPuzzle();

        const created = await createAsBrowser(state, state.groups.slice(1).map(({ id }) => id));

        expect(created).toEqual({ failed: 'refused' });
        expect(warn.mock.calls).toEqual([['[rooms] failed: create (code 400)']]);
        warn.mockRestore();
    });

    function newPuzzle(): GameState {
        return createNewGame(
            'blank', { width: 600, height: 400 }, VIEWPORT, { cols: 4, rows: 3 },
            { cutStyle: 'classic', seed: 20261230 },
        );
    }

    async function createAsBrowser(state: GameState, order: readonly number[]): Promise<CreateResult> {
        const send = globalThis.fetch;
        vi.stubGlobal('fetch', (input: URL, init: RequestInit) => {
            const headers = new Headers(init.headers);
            headers.set('Origin', ORIGIN);
            return send(input, { ...init, headers });
        });
        try {
            return (await createRoom(state, order, base, new AbortController().signal))!;
        } finally {
            vi.unstubAllGlobals();
        }
    }

    async function join(): Promise<Player> {
        const waiting: ServerMessage[] = [];
        let sync: RoomSync | null = null;
        const connection = openRoomConnection({
            base,
            invite,
            onMessage: (message) => {
                if (sync) sync.receive(message);
                else waiting.push(message);
            },
            onEnd: (end) => ends.push(end),
            createSocket: (url) =>
                new (WebSocket as unknown as SocketWithHeaders)(url, { headers: { Origin: ORIGIN } }),
        });
        connections.push(connection);

        await vi.waitFor(() => expect(waiting.map(({ t }) => t)).toEqual(['definition']), WAIT);
        const { definition, digest } = waiting.shift() as Incoming<'definition'>;
        const state = await buildRoomGame({ definition, digest, viewport: VIEWPORT });
        if (typeof state === 'string') throw new Error(state);
        expect(waiting).toEqual([]);
        connection.send({ t: 'ready' });
        await vi.waitFor(() => expect(waiting.map(({ t }) => t)).toContain('snapshot'), WAIT);
        const initial = waiting.shift() as Incoming<'snapshot'>;
        expect(applyRoomTable(state, initial.groups)).toBe(true);

        const edits = createTableEdits({ getState: () => state, renderer: createFakeRenderer() });
        const refused: number[][] = [];
        const players = [initial.players.length];
        const started = startGlidingSync({
            state,
            tableEdits: edits,
            connection,
            initial,
            setOrder: () => {},
            onChanged: () => {},
            onHolds: () => {},
            onPlayers: ({ length }) => players.push(length),
            onRefused: (ids) => refused.push([...ids]),
            onBroken: () => ends.push('broken'),
            requestFrame: (callback) => { setTimeout(callback, 0); },
            render: () => {},
        });
        for (const message of waiting.splice(0)) started.receive(message);
        sync = started;

        return { state, edits, sync: started, connection, refused, players };
    }
});

function place({ state }: Player, id: number, x: number, y: number, rotation = 0): void {
    const group = state.groupsById.get(id)!;
    group.position = { x, y };
    group.rotation = rotation;
}

function merge(player: Player, from: number, into: number): void {
    player.edits.commit([from], () => absorb(player, from, into));
}

function absorb({ state }: Player, from: number, into: number): { from: number; into: number }[] {
    expect(absorbGroup(state, from, into)).toBe(true);
    return [{ from, into }];
}

function mateOf({ state }: Player, id: number): number {
    return getBorderEdges(state.groupsById.get(id)!, state)[0].mateGroup.id;
}

function tableOf({ state }: Player): unknown[] {
    return state.groups
        .map(({ id, position, rotation, pieces }) =>
            ({ id, x: position.x, y: position.y, rotation, pieces: [...pieces.keys()].sort(ascending) }))
        .sort((a, b) => a.id - b.id);
}

function expectSamePieces(actual: Player, expected: Player): void {
    for (const { id } of expected.state.pieces) {
        const from = worldPositionOf(expected, id);
        const to = worldPositionOf(actual, id);
        expect(Math.hypot(to.x - from.x, to.y - from.y), `piece ${id}`).toBeLessThan(1e-6);
    }
}

function worldPositionOf({ state }: Player, pieceId: number): { x: number; y: number } {
    return getWorldPosition({ x: 0, y: 0 }, pieceId, state.pieceToGroup.get(pieceId)!);
}

function ascending(a: number, b: number): number {
    return a - b;
}
