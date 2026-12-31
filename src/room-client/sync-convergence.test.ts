import { describe, expect, it } from 'vitest';
import { absorbGroup } from '../game/absorb-group.js';
import { createNewGame } from '../game/index.js';
import type { GroupMerge } from '../game/table-edit.js';
import { createTableEdits, type TableEdits } from '../interaction/table-edits.js';
import { getBorderEdges } from '../model/helpers.js';
import type { GameState } from '../model/types.js';
import { createSeededRandom } from '../puzzle/seeded-random.js';
import { STALE_HOLD_MS, type ClientMessage, type ServerMessage } from '../rooms/protocol.js';
import { RoomCore } from '../rooms/server/room-core.js';
import { FakeRoomHost, type FakeSocket } from '../rooms/testing/fake-room-host.js';
import { createFakeRenderer } from '../test-helpers/fake-renderer.js';
import { FakeFrames } from '../test-helpers/fake-frames.js';
import { FakeTimers } from '../test-helpers/fake-timers.js';
import { applyRoomTable, createRequestOf } from './room-game.js';
import { startGlidingSync } from './gliding-sync.js';
import type { RoomSync } from './room-sync.js';

const INVITE = { room: '0123456789abcdef', key: 'ab'.repeat(16) };
const SEEDS = [...Array.from({ length: 200 }, (_, index) => index + 1), 9084, 18663, 7168];
const ROUNDS = 3;
const STEPS_PER_ROUND = 80;

type Snapshot = Extract<ServerMessage, { t: 'snapshot' }>;

interface Player {
    socket: FakeSocket;
    color: number;
    state: GameState;
    edits: TableEdits;
    sync: RoomSync;
    timers: FakeTimers;
    frames: FakeFrames;
    outgoing: ClientMessage[];
    incoming: ServerMessage[];
    dragged: number[];
}

describe('three players acting at once', () => {
    it.each(SEEDS)('end up with the table and the holds of the server, seed %i', async (seed) => {
        const room = await openRoom(seed);

        for (let round = 0; round < ROUNDS; round++) {
            for (let step = 0; step < STEPS_PER_ROUND; step++) room.act();
            room.settle();
            await room.expectInStep(`round ${round}, pieces still held`);

            room.releaseAll();
            room.settle();
            await room.expectInStep(`round ${round}, everything released`);
        }
    });
});

async function openRoom(seed: number) {
    const random = createSeededRandom(seed);
    const below = (limit: number): number => Math.floor(random() * limit);
    const pick = <T>(items: readonly T[]): T => items[below(items.length)];

    const host = new FakeRoomHost();
    const core = new RoomCore(host);
    const first = newGame();
    await core.create(INVITE, createRequestOf(first, first.groups.map(({ id }) => id)));
    const players: Player[] = [];
    const broken: string[] = [];
    for (let i = 0; i < 3; i++) players.push(await join());
    collect();

    async function connect(): Promise<{ socket: FakeSocket; snapshot: Snapshot }> {
        let socket: FakeSocket | undefined;
        await core.connect(INVITE, () => (socket = host.open()));
        core.message(socket!, JSON.stringify({ t: 'ready' }));
        const snapshot = socket!.take().find((message): message is Snapshot => message.t === 'snapshot');

        return { socket: socket!, snapshot: snapshot! };
    }

    async function join(): Promise<Player> {
        const { socket, snapshot } = await connect();
        const state = newGame();
        expect(applyRoomTable(state, snapshot.groups)).toBe(true);
        const edits = createTableEdits({ getState: () => state, renderer: createFakeRenderer() });
        const timers = new FakeTimers();
        const frames = new FakeFrames();
        const outgoing: ClientMessage[] = [];
        const sync = startGlidingSync({
            state,
            tableEdits: edits,
            connection: { send: (message) => outgoing.push(structuredClone(message)), setHolding: () => {} },
            initial: snapshot,
            setOrder: () => {},
            onChanged: () => {},
            onHolds: () => {},
            onPlayers: () => {},
            onRefused: (ids) => { player.dragged = player.dragged.filter((id) => !ids.includes(id)); },
            onBroken: () => broken.push(`player ${snapshot.you}`),
            timers,
            now: frames.now,
            requestFrame: frames.requestFrame,
            render: () => {},
        });
        const player: Player = {
            socket, color: snapshot.you, state, edits, sync, timers, frames, outgoing, incoming: [], dragged: [],
        };

        return player;
    }

    function collect(): void {
        for (const { socket, incoming } of players) incoming.push(...socket.take());
    }

    function deliverToServer({ socket, outgoing }: Player): void {
        const message = outgoing.shift();
        if (!message) return;
        core.message(socket, JSON.stringify(message));
        collect();
    }

    function deliverToPlayer({ incoming, sync }: Player): void {
        const message = incoming.shift();
        if (message) sync.receive(message);
    }

    function pass(ms: number): void {
        host.advance(ms);
        for (const { timers, frames } of players) {
            timers.advance(ms);
            frames.advance(ms);
        }
    }

    function act(): void {
        pass(100);
        for (const player of players) {
            if (random() < 0.7) deliverToServer(player);
            if (random() < 0.7) deliverToPlayer(player);
        }
        const player = pick(players);
        const choice = random();
        if (choice < 0.33) deliverToServer(player);
        else if (choice < 0.62) deliverToPlayer(player);
        else if (choice < 0.63) letHoldsGoStale();
        else if (choice < 0.67) placeAndCommit(player, freeGroups(player));
        else if (player.dragged.length === 0) grabOrPlace(player);
        else if (random() < 0.6) player.edits.move(player.dragged, () => placeAnywhere(player, player.dragged));
        else release(player);
    }

    function letHoldsGoStale(): void {
        for (const { socket } of players) socket.pingAt = host.time;
        host.advance(STALE_HOLD_MS + 1);
        pick(players).socket.pingAt = host.time;
    }

    function freeGroups({ state, sync }: Player): number[] {
        return state.groups.map(({ id }) => id).filter((id) => !sync.heldByOthers(id));
    }

    function grabOrPlace(player: Player): void {
        const all = player.state.groups.map(({ id }) => id);
        const candidates = random() < 0.1 ? all : freeGroups(player);
        if (candidates.length === 0) return;
        const ids = [...new Set(random() < 0.3 ? [pick(candidates), pick(candidates)] : [pick(candidates)])];
        if (random() < 0.3) {
            placeAndCommit(player, ids);
            return;
        }
        player.dragged = ids;
        player.edits.hold(ids, { raise: random() < 0.8 });
    }

    function placeAnywhere({ state }: Player, ids: readonly number[]): void {
        for (const id of ids) {
            const group = state.groupsById.get(id);
            if (!group) continue;
            group.position = { x: below(1000), y: below(1000) };
            group.rotation = below(4) * 90;
        }
    }

    function placeAndCommit(player: Player, ids: readonly number[]): void {
        player.dragged = [];
        player.edits.commit(ids, () => {
            placeAnywhere(player, ids);
            return [];
        });
    }

    function release(player: Player): void {
        const ids = player.dragged;
        player.dragged = [];
        player.edits.commit(ids, () => {
            const merges = random() < 0.35 ? mergeWithMate(player, ids[0]) : [];
            if (random() < 0.4) player.edits.raise(pick(player.state.groups).id);
            return merges;
        });
    }

    function mergeWithMate({ state, sync }: Player, from: number): GroupMerge[] {
        const group = state.groupsById.get(from);
        if (!group) return [];
        const mates = getBorderEdges(group, state)
            .map(({ mateGroup }) => mateGroup.id)
            .filter((id) => !sync.heldByOthers(id));
        if (mates.length === 0) return [];
        const into = pick(mates);
        expect(absorbGroup(state, from, into)).toBe(true);

        return [{ from, into }];
    }

    function releaseAll(): void {
        for (const player of players) if (player.dragged.length > 0) release(player);
    }

    function settle(): void {
        do {
            pass(500);
            for (const player of players) {
                player.socket.pingAt = host.time;
                while (player.outgoing.length > 0) deliverToServer(player);
            }
            for (const player of players) while (player.incoming.length > 0) deliverToPlayer(player);
        } while (players.some(({ outgoing, timers, frames }) => outgoing.length > 0 || timers.size > 0 || frames.size > 0));
    }

    async function expectInStep(when: string): Promise<void> {
        expect(broken, `fell out of step for good, ${when}`).toEqual([]);
        const { socket, snapshot } = await connect();
        const table = snapshot.groups.map(([id, x, y, rotation, pieces]) => ({ id, x, y, rotation, pieces }));
        for (const { color, state, sync } of players) {
            const heldByOthers = snapshot.holds.filter(([, holder]) => holder !== color).map(([id]) => id);
            expect(tableOf(state), `table of player ${color}, ${when}`).toEqual(table);
            expect(
                state.groups.map(({ id }) => id).filter((id) => sync.heldByOthers(id)).sort(ascending),
                `holds seen by player ${color}, ${when}`,
            ).toEqual(heldByOthers);
        }
        socket.hangUp();
        core.closed(socket, 1000);
        collect();
    }

    return { act, settle, releaseAll, expectInStep };
}

function newGame(): GameState {
    return createNewGame(
        'blank', { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 4, rows: 3 },
        { cutStyle: 'classic', seed: 20261230 },
    );
}

function tableOf(state: GameState) {
    return state.groups
        .map(({ id, position, rotation, pieces }) =>
            ({ id, x: position.x, y: position.y, rotation, pieces: [...pieces.keys()].sort(ascending) }))
        .sort((a, b) => a.id - b.id);
}

function ascending(a: number, b: number): number {
    return a - b;
}
