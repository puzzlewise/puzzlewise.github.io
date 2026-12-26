import type { Edge, GameState, Piece, PieceBounds, PieceGroup, Point } from '../model/types.js';
import {
    buildGroupIndexes,
    buildPiecesById,
    getPiece,
    getWorldPosition,
    localToWorld,
    moveGroup,
    rotatePoint,
    solvedPiecePosition,
} from '../model/helpers.js';
import { computePieceBounds } from '../model/derive.js';
import { sealPieceGeometry } from '../model/seal-geometry.js';
import { generateProceduralPuzzle } from '../puzzle/procedural-generator.js';
import { pieceCenterLocal } from '../game/group-bounds.js';
import { rotateGroup } from '../game/rotate-group.js';
import { ROTATION_COMPLETE_AT_FRACTION } from '../game/snap-proximity-rotation.js';

export { buildPiecesById };

export interface MakePieceOpts {
    id?: number;
    edges?: Edge[];
    imageOffset?: Point;
    bounds?: PieceBounds;
}

export function makePiece(opts: MakePieceOpts = {}): Piece {
    const edges = opts.edges ?? [];
    return {
        id: opts.id ?? 0,
        edges,
        imageOffset: opts.imageOffset ?? { x: 0, y: 0 },
        bounds: opts.bounds ?? computePieceBounds({ edges }),
    };
}

export interface MakeRectPieceOpts {
    id?: number;
    width?: number;
    height?: number;
    col?: number;
    row?: number;
    imageOffset?: Point;
    bounds?: PieceBounds;
}

export function makeRectPiece(opts: MakeRectPieceOpts = {}): Piece {
    const id = opts.id ?? 0;
    const width = opts.width ?? 100;
    const height = opts.height ?? 100;
    const col = opts.col ?? id;
    const row = opts.row ?? 0;
    const base = id * 4;

    const edges: Edge[] = [
        {
            id: base,
            mateEdgeId: -1,
            matePieceId: -1,
            path: `L${width},0`,
            start: { x: 0, y: 0 },
            end: { x: width, y: 0 },
        },
        {
            id: base + 1,
            mateEdgeId: -1,
            matePieceId: -1,
            path: `L${width},${height}`,
            start: { x: width, y: 0 },
            end: { x: width, y: height },
        },
        {
            id: base + 2,
            mateEdgeId: -1,
            matePieceId: -1,
            path: `L0,${height}`,
            start: { x: width, y: height },
            end: { x: 0, y: height },
        },
        {
            id: base + 3,
            mateEdgeId: -1,
            matePieceId: -1,
            path: 'L0,0',
            start: { x: 0, y: height },
            end: { x: 0, y: 0 },
        },
    ];

    return {
        id,
        edges,
        imageOffset: opts.imageOffset ?? {
            x: -col * width || 0,
            y: -row * height || 0,
        },
        bounds: opts.bounds ?? computePieceBounds({ edges }),
    };
}

export function makeOutlinePiece(id: number, outline: readonly Point[], edgeCount = 4): Piece {
    const per = Math.ceil(outline.length / edgeCount);
    const edges: Edge[] = [];
    for (let k = 0; k * per < outline.length; k++) {
        const from = k * per;
        const to = Math.min(outline.length, from + per);
        const run = [...outline.slice(from + 1, to), outline[to % outline.length]];
        edges.push({
            id: id * 100000 + k,
            mateEdgeId: -1,
            matePieceId: -1,
            path: run.map((p) => `L ${p.x} ${p.y}`).join(' '),
            start: outline[from],
            end: outline[to % outline.length],
        });
    }
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    return {
        id,
        edges,
        imageOffset: { x: 0, y: 0 },
        bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
    };
}

export function combOutline(teeth: number, height = 20): Point[] {
    const points: Point[] = [];
    for (let i = 0; i < teeth; i++) {
        points.push({ x: 2 * i, y: 0 }, { x: 2 * i, y: height }, { x: 2 * i + 1, y: height }, { x: 2 * i + 1, y: 0 });
    }
    points.push({ x: 2 * teeth, y: -2 }, { x: 0, y: -2 });
    return points;
}

export function makeGameState(overrides: Partial<GameState> = {}): GameState {
    const pieces = overrides.pieces ?? [];
    const groups = overrides.groups ?? [];
    const { groupsById, pieceToGroup } = buildGroupIndexes(groups);

    const base: GameState = {
        pieces,
        groups,
        piecesById: buildPiecesById(pieces),
        groupsById,
        pieceToGroup,
        imageUrl: 'test.jpg',
        imageSize: { width: 800, height: 600 },
        gridSize: { cols: 8, rows: 6 },
        completed: false,
    };
    return { ...base, ...overrides };
}

export function makeMatedPiecePair(): { piece0: Piece; piece1: Piece } {
    const edge = (
        id: number, start: Point, end: Point,
        matePieceId = -1, mateEdgeId = -1,
    ): Edge => ({ id, matePieceId, mateEdgeId, path: '', start, end });

    const piece0 = makePiece({ id: 0, edges: [
        edge(10, { x: 0, y: 0 }, { x: 100, y: 0 }),
        edge(0, { x: 100, y: 0 }, { x: 100, y: 100 }, 1, 1),
        edge(11, { x: 100, y: 100 }, { x: 0, y: 100 }),
        edge(12, { x: 0, y: 100 }, { x: 0, y: 0 }),
    ] });
    const piece1 = makePiece({ id: 1, edges: [
        edge(13, { x: 0, y: 0 }, { x: 100, y: 0 }),
        edge(14, { x: 100, y: 0 }, { x: 100, y: 100 }),
        edge(15, { x: 100, y: 100 }, { x: 0, y: 100 }),
        edge(1, { x: 0, y: 100 }, { x: 0, y: 0 }, 0, 0),
    ] });

    return { piece0, piece1 };
}

export function makeMatedRow(count: number): Piece[] {
    return Array.from({ length: count }, (_, i) => {
        const base = i * 10;
        const hasNext = i < count - 1;
        const hasPrevious = i > 0;
        return makePiece({ id: i, edges: [
            {
                id: base, matePieceId: -1, mateEdgeId: -1,
                path: '', start: { x: 0, y: 0 }, end: { x: 100, y: 0 },
            },
            {
                id: base + 1, matePieceId: hasNext ? i + 1 : -1, mateEdgeId: hasNext ? base + 13 : -1,
                path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 },
            },
            {
                id: base + 2, matePieceId: -1, mateEdgeId: -1,
                path: '', start: { x: 100, y: 100 }, end: { x: 0, y: 100 },
            },
            {
                id: base + 3, matePieceId: hasPrevious ? i - 1 : -1, mateEdgeId: hasPrevious ? base - 9 : -1,
                path: '', start: { x: 0, y: 100 }, end: { x: 0, y: 0 },
            },
        ] });
    });
}

export function makeMatedPairState(rotation: number, nudge = { x: 0, y: 0 }): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    const into: PieceGroup = {
        id: 10, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 40, y: 60 }, rotation,
    };
    const mated = localToWorld({ x: 100, y: 0 }, into);
    const from: PieceGroup = {
        id: 11,
        pieces: new Map([[1, { x: 0, y: 0 }]]),
        position: { x: mated.x + nudge.x, y: mated.y + nudge.y },
        rotation,
    };
    return makeGameState({ pieces: [piece0, piece1], groups: [into, from], rotationMode: 'free' });
}

export function makeCenteredGroup(
    id: number,
    pieceId: number,
    center: Point,
    rotation = 0,
): PieceGroup {
    const r = rotatePoint({ x: 50, y: 50 }, rotation);
    return {
        id,
        pieces: new Map([[pieceId, { x: 0, y: 0 }]]),
        position: { x: center.x - r.x, y: center.y - r.y },
        rotation,
    };
}

export function makeWideRowScenario(rotationDeg: number): {
    state: GameState;
    movedGroup: PieceGroup;
    targetGroup: PieceGroup;
    piece0: Piece;
    piece1: Piece;
} {
    const { piece0, piece1 } = makeMatedPiecePair();
    const edge = (id: number, start: Point, end: Point): Edge =>
        ({ id, matePieceId: -1, mateEdgeId: -1, path: '', start, end });
    const fillers = [2, 3, 4, 5].map((id) => makePiece({ id, edges: [
        edge(id * 10, { x: 0, y: 0 }, { x: 100, y: 0 }),
        edge(id * 10 + 1, { x: 100, y: 0 }, { x: 100, y: 100 }),
        edge(id * 10 + 2, { x: 100, y: 100 }, { x: 0, y: 100 }),
        edge(id * 10 + 3, { x: 0, y: 100 }, { x: 0, y: 0 }),
    ] }));
    const r = rotatePoint({ x: 50, y: 50 }, rotationDeg);
    const movedGroup: PieceGroup = {
        id: 11,
        pieces: new Map([
            [1, { x: 0, y: 0 }], [2, { x: 100, y: 0 }], [3, { x: 200, y: 0 }],
            [4, { x: 300, y: 0 }], [5, { x: 400, y: 0 }],
        ]),
        position: { x: 150 - r.x, y: 50 - r.y },
        rotation: rotationDeg,
    };
    const targetGroup: PieceGroup = {
        id: 10,
        pieces: new Map([[0, { x: 0, y: 0 }]]),
        position: { x: 0, y: 0 },
        rotation: 0,
    };
    const state = makeGameState({
        pieces: [piece0, piece1, ...fillers],
        groups: [targetGroup, movedGroup],
        rotationMode: 'free',
    });
    return { state, movedGroup, targetGroup, piece0, piece1 };
}

export function makeSavedGameState(): GameState {
    const pieces = [makeRectPiece({ id: 0 })];
    const groups: PieceGroup[] = [
        { id: 0, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 },
    ];
    return makeGameState({ pieces, groups, imageUrl: 'test-image.jpg' });
}

export function makeTwoMatedEndsRow(closest: 1 | 5): { state: GameState } {
    const { state: base, movedGroup, targetGroup } = makeWideRowScenario(8);
    const piece5 = getPiece(base, 5);
    piece5.edges[1] = { ...piece5.edges[1], matePieceId: 6, mateEdgeId: 63 };
    const piece6 = makePiece({ id: 6, edges: [
        { id: 60, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
        { id: 61, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } },
        { id: 62, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 100 }, end: { x: 0, y: 100 } },
        { id: 63, matePieceId: 5, mateEdgeId: 51, path: '', start: { x: 0, y: 100 }, end: { x: 0, y: 0 } },
    ] });

    const rampDistance = (fraction: number): number =>
        18 * (ROTATION_COMPLETE_AT_FRACTION + fraction * (1 - ROTATION_COMPLETE_AT_FRACTION));
    const [d1, d5] = closest === 1
        ? [rampDistance(0.25), rampDistance(0.5)]
        : [rampDistance(0.5), rampDistance(0.25)];
    const center5 = getWorldPosition({ x: 50, y: 50 }, 5, movedGroup);
    const state = makeGameState({
        pieces: [...base.pieces, piece6],
        groups: [
            { ...targetGroup, position: { x: -d1, y: 0 } },
            movedGroup,
            {
                id: 12,
                pieces: new Map([[6, { x: 0, y: 0 }]]),
                position: { x: center5.x + 50 + d5, y: center5.y - 50 },
                rotation: 0,
            },
        ],
        rotationMode: 'free',
    });
    return { state };
}

export interface LegacyClassicMateScenario {
    state: GameState;
    movedGroup: PieceGroup;
    targetGroup: PieceGroup;
    movedPiece: Piece;
    movedEdge: Edge;
    targetPiece: Piece;
    targetEdge: Edge;
}

export function makeLegacyClassicMateScenarios(
    rotationDeg: number,
    displacement: Point,
): LegacyClassicMateScenario[] {
    const pieces = sealPieceGeometry(
        generateProceduralPuzzle(6, 4, { width: 600, height: 400 }, 12345),
    );
    const scenarios: LegacyClassicMateScenario[] = [];
    for (const movedSeed of pieces) {
        for (const edgeSeed of movedSeed.edges) {
            if (edgeSeed.matePieceId < 0) continue;
            const groups: PieceGroup[] = pieces.map((piece) => ({
                id: piece.id,
                pieces: new Map([[piece.id, { x: 0, y: 0 }]]),
                position: solvedPiecePosition(piece),
                rotation: 0,
            }));
            const state = makeGameState({ pieces, groups, rotationMode: 'free' });
            const movedPiece = getPiece(state, movedSeed.id);
            const targetPiece = getPiece(state, edgeSeed.matePieceId);
            const movedGroup = groups[movedPiece.id];
            rotateGroup(
                movedGroup, state.piecesById, rotationDeg,
                pieceCenterLocal(movedGroup, movedPiece),
            );
            moveGroup(movedGroup, displacement);
            scenarios.push({
                state,
                movedGroup,
                targetGroup: groups[targetPiece.id],
                movedPiece,
                movedEdge: movedPiece.edges.find((e) => e.id === edgeSeed.id)!,
                targetPiece,
                targetEdge: targetPiece.edges.find((e) => e.id === edgeSeed.mateEdgeId)!,
            });
        }
    }
    return scenarios;
}
