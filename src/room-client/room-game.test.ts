/**
 * @vitest-environment jsdom
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { applyProgress } from '../game/reconstruct-groups.js';
import { absorbGroup } from '../game/absorb-group.js';
import { createNewGame, GenerationCanceledError, type InitOptions } from '../game/index.js';
import { rotateGroup } from '../game/rotate-group.js';
import { applyTableEdit, readGroupTransforms } from '../game/table-edit.js';
import { getBorderEdges, getWorldPosition, moveGroup } from '../model/helpers.js';
import type { GameState, PieceGroup, Point } from '../model/types.js';
import { loadSavedGame, saveNewPuzzle } from '../persistence/index.js';
import { preloadTracedTabGenerator } from '../puzzle/topology/traced-tab-loader.js';
import { digestMateGraph, indexMates } from '../rooms/mate-graph.js';
import { parseCreateRequest } from '../rooms/parse.js';
import type { CreateRequest, WireGroup } from '../rooms/protocol.js';
import { applyCommit } from '../rooms/room-rules.js';
import { parseTable, tableToWire } from '../rooms/room-table.js';
import { decodePayload, encodePayload, gameStateToPayload } from '../sharing/index.js';
import { applyRoomTable, buildRoomGame, createRequestOf, roomDefinitionOf } from './room-game.js';

const VIEWPORT = { width: 800, height: 600 };
const SEED = 20261230;

const STYLES: [string, InitOptions][] = [
    ['classic', { cutStyle: 'classic' }],
    ['fractal without a border', { cutStyle: 'fractal', fractalConfig: { borderless: true } }],
    ['wavy without a border', { cutStyle: 'wavy', wavyConfig: { borderless: true } }],
    ['triangles', { cutStyle: 'triangles' }],
    ['composable', { cutStyle: 'composable' }],
];

beforeAll(() => preloadTracedTabGenerator());

describe('createRequestOf', () => {
    it('makes a request the room server accepts', () => {
        const state = smallGame();

        const parsed = parseCreateRequest(JSON.stringify(createRequestOf(state, orderOf(state))));

        expect(parsed).toMatchObject({ ok: true });
    });

    it('names each group and the stacking order after the lowest piece in the group', () => {
        const state = smallGame();
        applyProgress(state, { m: [[1, 2]] });
        const joined = state.pieceToGroup.get(1)!;
        expect(joined.id).not.toBe(1);

        const request = createRequestOf(state, [joined.id, 5, 4, 3, 0]);

        expect(request.groups.map(([id, , , , pieces]) => [id, pieces])).toEqual([
            [0, [0]], [3, [3]], [4, [4]], [5, [5]], [1, [1, 2]],
        ]);
        expect(request.order).toEqual([1, 5, 4, 3, 0]);
    });

    it('leaves groups that are not on the table out of the stacking order', () => {
        const state = smallGame();

        expect(createRequestOf(state, [5, 99, 4, 3, 2, 1, 0]).order).toEqual([5, 4, 3, 2, 1, 0]);
    });
});

describe('a table sent through a room', () => {
    it.each(STYLES)('arrives as the sender laid it out for %s', async (_name, options) => {
        const sender = newGame({ ...options, rotationMode: 'quarter-turn' });
        const joined = joinTwoGroups(sender, 'lower');
        rotateGroup(joined, sender.piecesById, 90);
        moveGroup(joined, { x: 123.25, y: -67.5 });

        const request = createRequestOf(sender, orderOf(sender));
        const receiver = await receive(request);

        expect(parseCreateRequest(JSON.stringify(request))).toMatchObject({ ok: true });
        expect(orderOf(receiver)).toEqual(sender.groups.map(wireIdOf));
        for (const group of sender.groups) {
            const received = receiver.groupsById.get(wireIdOf(group))!;
            expectSamePoint(received.position, group.position);
            expect(received.rotation).toBeCloseTo(group.rotation, 6);
        }
        expectSameTable(receiver, sender);
    });

    it.each(STYLES)('shows every piece in place when a group is not anchored at its lowest piece for %s', async (_name, options) => {
        const sender = newGame({ ...options, rotationMode: 'free' });
        const joined = joinTwoGroups(sender, 'higher');
        rotateGroup(joined, sender.piecesById, 37);
        const lowest = Math.min(...joined.pieces.keys());
        expect(joined.pieces.get(lowest)).not.toEqual({ x: 0, y: 0 });

        const receiver = await receive(createRequestOf(sender, orderOf(sender)));

        expectSameTable(receiver, sender);
    });
});

describe('applyRoomTable', () => {
    const REFUSED: [string, (groups: WireGroup[]) => WireGroup[]][] = [
        ['no groups', () => []],
        ['a missing piece', (groups) => groups.slice(1)],
        ['a piece in two groups', (groups) => withPieces(groups, 1, [0, 1])],
        ['a piece twice in one group', (groups) => withPieces(groups, 0, [0, 0])],
        ['an unknown piece', (groups) => [...groups, [99, 0, 0, 0, [99]]]],
        ['a group without pieces', (groups) => [...groups, [99, 0, 0, 0, []]]],
        ['two groups with one id', (groups) => groups.map(([, ...rest], i) => [i === 1 ? 0 : i, ...rest])],
        ['groups named after pieces they do not hold', (groups) => withPieces(withPieces(groups, 0, [1]), 1, [0])],
        ['two joined pieces that are not mates', (groups) => withPieces(groups.filter(([id]) => id !== 5), 0, [0, 5])],
    ];

    it.each(REFUSED)('refuses %s and leaves the table alone', (_name, change) => {
        const state = smallGame();
        const before = [...state.groups];
        const contents = structuredClone(before);
        const { groups } = createRequestOf(state, orderOf(state));

        expect(applyRoomTable(state, change(groups))).toBe(false);

        expect(state.groups).toHaveLength(before.length);
        state.groups.forEach((group, i) => expect(group).toBe(before[i]));
        expect(state.groups).toEqual(contents);
    });

    it('lays a group out the same whatever order its pieces are listed in', () => {
        const [a, b] = [smallGame(), smallGame()];
        const { groups } = createRequestOf(a, orderOf(a));
        const rest = groups.filter(([id]) => id !== 1);

        expect(applyRoomTable(a, withPieces(rest, 0, [0, 1]))).toBe(true);
        expect(applyRoomTable(b, withPieces(rest, 0, [1, 0]))).toBe(true);

        expectSameTable(b, a);
    });
});

describe('a room game kept as a copy', () => {
    it('loads again with its merged groups where they were', async () => {
        const sender = newGame({ cutStyle: 'classic', rotationMode: 'free' }, { cols: 3, rows: 2 });
        const joined = joinTwoGroups(sender, 'higher');
        rotateGroup(joined, sender.piecesById, 37);
        moveGroup(joined, { x: 123.25, y: -67.5 });
        const game = await receive(createRequestOf(sender, orderOf(sender)));

        expect(saveNewPuzzle(game)).toBe('ok');
        const loaded = loadSavedGame();

        if (loaded.status !== 'ok') throw new Error(loaded.status);
        expect(loaded.state.groups.map(layoutOf)).toEqual(game.groups.map(layoutOf));
        expect(Math.max(...loaded.state.groups.map(({ pieces }) => pieces.size))).toBe(2);
    });
});

describe('a merge made in a room', () => {
    it.each([
        { from: 0, into: 1 },
        { from: 1, into: 0 },
    ])('shows the same table to a player who joins after $from joined $into', async ({ from, into }) => {
        const creator = newGame({ cutStyle: 'classic', rotationMode: 'free' }, { cols: 3, rows: 2 });
        const request = createRequestOf(creator, orderOf(creator));
        const mates = indexMates(request.mates);
        const table = parseTable(request.groups, request.order, mates)!;
        const player = await receive(request);
        const groups = readGroupTransforms(player, [from, into]);
        const merges = [{ from, into }];

        expect(applyTableEdit(player, { kind: 'commit', groups, merges, raised: [], released: [from] })).toBe(true);
        expect(applyCommit(table, mates, new Map(), 0, {
            t: 'commit',
            n: 1,
            groups: groups.map(({ id, x, y, rotation }) => [id, x, y, rotation]),
            merges: merges.map((merge) => [merge.from, merge.into]),
            raised: [],
        })).not.toBeNull();
        const late = await receive({ ...request, ...tableToWire(table) });

        expect(late.groupsById.get(into)!.pieces.size).toBe(2);
        expectSameTable(late, player);
    });
});

describe('buildRoomGame', () => {
    it('refuses a definition it cannot read', async () => {
        expect(await buildRoomGame({ definition: 'x', digest: '0000000000000000', viewport: VIEWPORT })).toBe('unreadable');
    });

    it('refuses a puzzle that is cut differently here', async () => {
        const definition = roomDefinitionOf(smallGame());

        expect(await buildRoomGame({ definition, digest: '0000000000000000', viewport: VIEWPORT })).toBe('cut-differs');
    });

    it('carries the picture and its credit', async () => {
        const sender = smallGame();
        sender.imageUrl = 'https://images.unsplash.com/photo-123?w=1080';
        sender.attribution = {
            photographerName: 'Ada',
            photographerUrl: 'https://unsplash.com/@ada',
            photoUrl: 'https://unsplash.com/photos/123',
            credit: [{ text: 'Photo: ' }, { text: 'Ada', href: 'https://example.com/ada', role: 'photographer' }],
        };

        const state = await build(createRequestOf(sender, orderOf(sender)));

        expect(state.imageUrl).toBe(sender.imageUrl);
        expect(state.attribution).toEqual(sender.attribution);
    });

    it.each(['blank', 'data:image/png;base64,AAAA'])('opens without a picture for %s', async (imageUrl) => {
        const sender = smallGame();
        sender.imageUrl = imageUrl;

        const state = await build(createRequestOf(sender, orderOf(sender)));

        expect(state.imageUrl).toBeNull();
    });

    it('ignores progress in the definition', async () => {
        const sender = smallGame();
        applyProgress(sender, { m: [[0, 1]] });
        const definition = encodePayload(gameStateToPayload(sender, { includeProgress: true }));
        expect(decodePayload(definition)!.pr).toBeDefined();

        const state = await build({ ...createRequestOf(sender, orderOf(sender)), definition });

        expect(state.groups.every((g) => g.pieces.size === 1)).toBe(true);
    });

    it('stops when it is canceled', async () => {
        const request = createRequestOf(smallGame(), []);

        await expect(buildRoomGame({
            definition: request.definition,
            digest: digestMateGraph(request.mates),
            viewport: VIEWPORT,
            signal: AbortSignal.abort(),
        })).rejects.toBeInstanceOf(GenerationCanceledError);
    });
});

describe('roomDefinitionOf', () => {
    it('leaves out which pieces are joined', () => {
        const state = smallGame();
        applyProgress(state, { m: [[0, 1]] });

        expect(decodePayload(roomDefinitionOf(state))!.pr).toBeUndefined();
    });
});

function newGame(options: InitOptions, gridSize = { cols: 6, rows: 4 }): GameState {
    return createNewGame('blank', { width: 600, height: 400 }, VIEWPORT, gridSize, { seed: SEED, ...options });
}

function smallGame(): GameState {
    return newGame({ cutStyle: 'classic' }, { cols: 3, rows: 2 });
}

function orderOf(state: GameState): number[] {
    return state.groups.map((g) => g.id);
}

function wireIdOf(group: PieceGroup): number {
    return Math.min(...group.pieces.keys());
}

function layoutOf({ id, pieces, position, rotation }: PieceGroup): unknown {
    return { id, pieces: [...pieces], position, rotation };
}

function withPieces(groups: WireGroup[], groupId: number, pieces: number[]): WireGroup[] {
    return groups.map(([id, x, y, rotation, own]) => [id, x, y, rotation, id === groupId ? pieces : own]);
}

function joinTwoGroups(state: GameState, survivor: 'lower' | 'higher'): PieceGroup {
    const group = state.groups[0];
    const { mateGroup } = getBorderEdges(group, state)[0];
    const [lower, higher] = [group, mateGroup].sort((a, b) => Math.min(...a.pieces.keys()) - Math.min(...b.pieces.keys()));
    const [from, into] = survivor === 'lower' ? [higher, lower] : [lower, higher];
    expect(absorbGroup(state, from.id, into.id)).toBe(true);

    return into;
}

async function build(request: CreateRequest) {
    const built = await buildRoomGame({
        definition: request.definition,
        digest: digestMateGraph(request.mates),
        viewport: VIEWPORT,
    });
    if (typeof built === 'string') throw new Error(built);

    return built;
}

async function receive(request: CreateRequest): Promise<GameState> {
    const state = await build(request);
    expect(applyRoomTable(state, request.groups)).toBe(true);

    return state;
}

function expectSameTable(actual: GameState, expected: GameState): void {
    expect(actual.groups).toHaveLength(expected.groups.length);
    for (const group of expected.groups) {
        const [anyPiece] = group.pieces.keys();
        const received = actual.pieceToGroup.get(anyPiece)!;
        expect(received.pieces.size).toBe(group.pieces.size);
        for (const pieceId of group.pieces.keys()) {
            for (const point of [{ x: 0, y: 0 }, { x: 100, y: 0 }]) {
                expectSamePoint(
                    getWorldPosition(point, pieceId, received),
                    getWorldPosition(point, pieceId, group),
                );
            }
        }
    }
}

function expectSamePoint(actual: Point, expected: Point): void {
    expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(1e-6);
}
