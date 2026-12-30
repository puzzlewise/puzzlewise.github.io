import { describe, expect, test } from 'vitest';
import { makeGameState, makeRectPiece } from '../../test-helpers/fixtures.js';
import type { Edge, GameState, Piece, PieceGroup, Point } from '../../model/types.js';
import type { RendererAppearance } from '../appearance.js';
import { addDebugStrokes, assembleIndices, drawPasses, type DrawPasses, silhouetteIndices } from './draw-list.js';
import { GeometryStore } from './geometry-store.js';
import { buildPieceFill, buildPieceStrokes, insideEvenOdd } from './piece-mesh.js';
import { Scene } from './scene.js';
import { KIND_DEBUG_STROKE, KIND_MATELESS, KIND_STROKE, MAIN_ATTRIBUTES, MAIN_VERTEX_FLOATS } from './shaders.js';
import { outsideCorner } from './corner-clip.js';
import { OUTLINE_HALF_WIDTH } from './stroke-mesh.js';

const APPEARANCE: RendererAppearance = {
    outline: 'outline',
    outlineColor: [0, 0, 0, 1],
    constantWidth: false,
    innerOutline: false,
    selectionGlowColor: [1, 1, 1, 1],
    backgroundColor: [0, 0, 0, 1],
    pieceOpacity: 1,
    debugPieces: false,
    matelessEdges: false,
};

const NO_DEBUG = { debugStrokes: false, mateless: false, clippedTips: false };
const OUTLINE: DrawPasses = { strokesUnder: true, fringe: true, strokesOver: false, ...NO_DEBUG };
const INNER: DrawPasses = { strokesUnder: false, fringe: true, strokesOver: true, ...NO_DEBUG };
const FILLS_ONLY: DrawPasses = { strokesUnder: false, fringe: false, strokesOver: false, ...NO_DEBUG };

function matedPieces(): Piece[] {
    const pieces = [makeRectPiece({ id: 0, col: 0 }), makeRectPiece({ id: 1, col: 1 })];
    Object.assign(pieces[0].edges[1], { matePieceId: 1, mateEdgeId: 7 });
    Object.assign(pieces[1].edges[3], { matePieceId: 0, mateEdgeId: 1 });
    return pieces;
}

function polygonPiece(id: number, firstEdgeId: number, points: Point[]): Piece {
    const edges: Edge[] = points.map((start, i) => {
        const end = points[(i + 1) % points.length];
        return { id: firstEdgeId + i, mateEdgeId: -1, matePieceId: -1, path: `L ${end.x} ${end.y}`, start, end };
    });
    return {
        id,
        edges,
        imageOffset: { x: 0, y: 0 },
        bounds: { minX: 0, minY: 0, maxX: 150, maxY: 30 },
    };
}

function acutePieces(): Piece[] {
    const pieces = [
        polygonPiece(0, 0, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 30 }, { x: 0, y: 30 }]),
        polygonPiece(1, 4, [{ x: 50, y: 30 }, { x: 100, y: 0 }, { x: 150, y: 30 }]),
    ];
    Object.assign(pieces[0].edges[1], { matePieceId: 1, mateEdgeId: 4 });
    Object.assign(pieces[1].edges[0], { matePieceId: 0, mateEdgeId: 1 });
    return pieces;
}

function group(id: number, pieces: [number, number][]): PieceGroup {
    return {
        id,
        pieces: new Map(pieces.map(([pieceId, x]) => [pieceId, { x, y: 0 }])),
        position: { x: 0, y: 0 },
        rotation: 0,
    };
}

function setup(
    groups: PieceGroup[],
    withStrokes = true,
    pieces = matedPieces(),
): { state: GameState; scene: Scene; store: GeometryStore } {
    const state = makeGameState({ pieces, groups });
    const meshes = pieces.map((p) => buildPieceFill(p, 0.05));
    const scene = new Scene(meshes, state);
    const store = new GeometryStore(pieces, (id) => scene.slotOfPiece(id));
    for (const mesh of meshes) store.addFill(mesh);
    if (withStrokes) for (const mesh of meshes) store.addStrokes(mesh, buildPieceStrokes(mesh));
    return { state, scene, store };
}

function wholeStroke(store: GeometryStore, edgeId: number): Uint32Array {
    const { band, startCap, endCap } = store.strokeParts(edgeId)!;
    return Uint32Array.from([...band, ...startCap, ...endCap]);
}

function concat(...parts: (Uint32Array | undefined)[]): number[] {
    return parts.flatMap((part) => Array.from(part!));
}

describe('drawPasses', () => {
    test('outline draws strokes under the fills', () => {
        expect(drawPasses(APPEARANCE, true)).toEqual(OUTLINE);
    });

    test('inner outline draws strokes over the fills instead', () => {
        expect(drawPasses({ ...APPEARANCE, innerOutline: true }, true)).toEqual(INNER);
    });

    test('constant width with inside outlines clips tips in the shader', () => {
        expect(drawPasses({ ...APPEARANCE, innerOutline: true, constantWidth: true }, true))
            .toEqual({ ...INNER, clippedTips: true });
        expect(drawPasses({ ...APPEARANCE, constantWidth: true }, true)).toEqual(OUTLINE);
    });

    test('none and shadow draw no strokes', () => {
        const none = { strokesUnder: false, fringe: true, strokesOver: false, ...NO_DEBUG };
        expect(drawPasses({ ...APPEARANCE, outline: 'none' }, true)).toEqual(none);
        expect(drawPasses({ ...APPEARANCE, outline: 'shadow', innerOutline: true }, true)).toEqual(none);
    });

    test('before strokes are built only fills are drawn', () => {
        expect(drawPasses({ ...APPEARANCE, innerOutline: true, debugPieces: true, matelessEdges: true }, false))
            .toEqual(FILLS_ONLY);
    });

    test('the debug toggles add their stroke passes', () => {
        expect(drawPasses({ ...APPEARANCE, debugPieces: true }, true)).toEqual({ ...OUTLINE, debugStrokes: true });
        expect(drawPasses({ ...APPEARANCE, outline: 'none', matelessEdges: true }, true))
            .toEqual({ strokesUnder: false, fringe: true, strokesOver: false, debugStrokes: false, mateless: true, clippedTips: false });
    });
});

describe('assembleIndices', () => {
    test('outline: per group in z-order, outer-edge strokes, then fills, then fringe', () => {
        const { scene, store } = setup([group(10, [[0, 0]]), group(11, [[1, 200]])]);
        scene.bringToFront(10);
        const s = (id: number) => wholeStroke(store, id);
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, OUTLINE))).toEqual(concat(
            s(4), s(5), s(6), s(7), store.fillIndices(1), f(4), f(5), f(6), f(7),
            s(0), s(1), s(2), s(3), store.fillIndices(0), f(0), f(1), f(2), f(3),
        ));
    });

    test('inner outline: fills, then fringe, then outer-edge bands on top, without caps at convex outer corners', () => {
        const { scene, store } = setup([group(10, [[0, 0]])]);
        const b = (id: number) => store.strokeParts(id)!.band;
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, INNER))).toEqual(concat(
            store.fillIndices(0), f(0), f(1), f(2), f(3), b(0), b(1), b(2), b(3),
        ));
    });

    test('inner outline keeps the caps where an outer edge meets an edge shared inside the group', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])]);
        const parts = (id: number) => store.strokeParts(id)!;
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, INNER))).toEqual(concat(
            store.fillIndices(0), store.fillIndices(1),
            f(0), f(2), f(3), f(4), f(5), f(6),
            parts(0).band, parts(0).endCap, parts(2).band, parts(2).startCap, parts(3).band,
            parts(4).band, parts(4).startCap, parts(5).band, parts(6).band, parts(6).endCap,
        ));
    });

    test('inner outline: at an acute convex corner between outer edges, inner tails replace the band ends and caps', () => {
        const { scene, store } = setup([group(10, [[0, 0]]), group(11, [[1, 200]])], true, acutePieces());
        scene.bringToFront(10);
        const parts = (id: number) => store.strokeParts(id)!;
        const f = (id: number) => store.fringeIndices(id);
        expect(parts(0).body.length).toBeLessThan(parts(0).band.length);
        expect(parts(6).body.length).toBeLessThan(parts(6).band.length);

        expect(Array.from(assembleIndices(scene, store, INNER))).toEqual(concat(
            store.fillIndices(1), f(4), f(5), f(6),
            parts(4).body, parts(4).startInnerTail, parts(5).body, parts(5).endInnerTail, parts(6).body, parts(6).bothInnerTails,
            store.fillIndices(0), f(0), f(1), f(2), f(3),
            parts(0).body, parts(0).endInnerTail, parts(1).body, parts(1).startInnerTail, parts(2).band, parts(3).band,
        ));
    });

    test('inner outline: an acute corner whose neighbor edge is shared inside the group keeps its band and cap', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 0]])], true, acutePieces());
        const parts = (id: number) => store.strokeParts(id)!;
        const f = (id: number) => store.fringeIndices(id);
        expect(parts(0).endInnerTail.length).toBeGreaterThan(0);

        expect(Array.from(assembleIndices(scene, store, INNER))).toEqual(concat(
            store.fillIndices(0), store.fillIndices(1),
            f(0), f(2), f(3), f(5), f(6),
            parts(0).band, parts(0).endCap, parts(2).band, parts(2).startCap, parts(3).band,
            parts(5).body, parts(5).endInnerTail, parts(5).startCap,
            parts(6).body, parts(6).startInnerTail, parts(6).endCap,
        ));
    });

    test('outline mode draws whole strokes at acute corners', () => {
        const { scene, store } = setup([group(10, [[0, 0]])], true, acutePieces());
        const s = (id: number) => wholeStroke(store, id);
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, OUTLINE))).toEqual(concat(
            s(0), s(1), s(2), s(3), store.fillIndices(0), f(0), f(1), f(2), f(3),
        ));
    });

    test('edges shared inside a group are left out', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])]);
        const s = (id: number) => wholeStroke(store, id);
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, OUTLINE))).toEqual(concat(
            s(0), s(2), s(3), s(4), s(5), s(6),
            store.fillIndices(0), store.fillIndices(1),
            f(0), f(2), f(3), f(4), f(5), f(6),
        ));
    });

    test.each([
        ['none and shadow', { ...OUTLINE, strokesUnder: false }],
        ['outline', OUTLINE],
        ['inner outline', INNER],
        ['constant-width inner outline', { ...INNER, clippedTips: true }],
    ])('a held group gets whole strokes under its fills and none over them with piece edges: %s', (_name, passes) => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])], true, acutePieces());
        scene.setHeld(10, [1, 0, 0, 1]);
        const s = (id: number) => wholeStroke(store, id);
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, passes))).toEqual(concat(
            s(0), s(2), s(3), s(5), s(6),
            store.fillIndices(0), store.fillIndices(1),
            f(0), f(2), f(3), f(5), f(6),
        ));
    });

    test('a held group leaves the other groups as they are', () => {
        const { scene, store } = setup([group(10, [[0, 0]]), group(11, [[1, 200]])]);
        const passes = { ...OUTLINE, strokesUnder: false };
        const plain = Array.from(assembleIndices(scene, store, passes));
        scene.setHeld(10, [1, 0, 0, 1]);

        expect(Array.from(assembleIndices(scene, store, passes))).toEqual([
            ...concat(...[0, 1, 2, 3].map((id) => wholeStroke(store, id))),
            ...plain,
        ]);
    });

    test('a held group draws no stroke before the strokes are built', () => {
        const { scene, store } = setup([group(10, [[0, 0]])], false);
        scene.setHeld(10, [1, 0, 0, 1]);

        expect(Array.from(assembleIndices(scene, store, FILLS_ONLY))).toEqual(concat(store.fillIndices(0)));
    });

    test('fills only when no stroke pass is enabled', () => {
        const { scene, store } = setup([group(10, [[0, 0]]), group(11, [[1, 200]])], false);
        expect(Array.from(assembleIndices(scene, store, FILLS_ONLY)))
            .toEqual(concat(store.fillIndices(0), store.fillIndices(1)));
    });

    test('writes into the scratch buffer when it is large enough', () => {
        const { scene, store } = setup([group(10, [[0, 0]])]);
        const scratch = new Uint32Array(100_000);

        const indices = assembleIndices(scene, store, OUTLINE, scratch);

        expect(indices.buffer).toBe(scratch.buffer);
        expect(Array.from(indices)).toEqual(Array.from(assembleIndices(scene, store, OUTLINE)));
    });

    test('each group\'s halos go first, under its strokes and fills, in z-order', () => {
        const { scene, store } = setup([group(10, [[0, 0]]), group(11, [[1, 200]])]);
        const halo = (n: number) => Uint32Array.of(n, n, n);
        const halos = (groupId: number) => (groupId === 10 ? [halo(900), halo(901)] : [halo(911)]);

        expect(Array.from(assembleIndices(scene, store, FILLS_ONLY, undefined, halos))).toEqual(concat(
            halo(900), halo(901), store.fillIndices(0), halo(911), store.fillIndices(1),
        ));
    });
});

describe('assembleIndices debug strokes', () => {
    const copies = (store: GeometryStore) => {
        store.addStrokeCopies(KIND_MATELESS);
        store.addStrokeCopies(KIND_DEBUG_STROKE);
        return {
            m: (id: number) => store.strokeCopy(KIND_MATELESS, id),
            d: (id: number) => store.strokeCopy(KIND_DEBUG_STROKE, id),
        };
    };

    test('mateless strokes go over the fills and fringe, under the inner outline', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])]);
        const { m } = copies(store);
        const parts = (id: number) => store.strokeParts(id)!;
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, { ...INNER, mateless: true }))).toEqual(concat(
            store.fillIndices(0), store.fillIndices(1),
            f(0), f(2), f(3), f(4), f(5), f(6),
            m(0), m(2), m(3), m(4), m(5), m(6),
            parts(0).band, parts(0).endCap, parts(2).band, parts(2).startCap, parts(3).band,
            parts(4).band, parts(4).startCap, parts(5).band, parts(6).band, parts(6).endCap,
        ));
    });

    test('with debug pieces, every piece edge gets a debug stroke over the fills, and mateless strokes go over those', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])]);
        const { m, d } = copies(store);
        const s = (id: number) => wholeStroke(store, id);
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(assembleIndices(scene, store, { ...OUTLINE, debugStrokes: true, mateless: true }))).toEqual(concat(
            s(0), s(2), s(3), s(4), s(5), s(6),
            store.fillIndices(0), store.fillIndices(1),
            f(0), f(2), f(3), f(4), f(5), f(6),
            d(0), d(1), d(2), d(3), d(4), d(5), d(6), d(7),
            m(0), m(2), m(3), m(4), m(5), m(6),
        ));
    });

    test('an edge with no mate edge keeps its mateless stroke when its mate piece is in the same group', () => {
        const pieces = matedPieces();
        Object.assign(pieces[0].edges[1], { mateEdgeId: -1 });
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])], true, pieces);
        const { m } = copies(store);

        expect(Array.from(assembleIndices(scene, store, { ...FILLS_ONLY, mateless: true }))).toEqual(concat(
            store.fillIndices(0), store.fillIndices(1),
            m(0), m(1), m(2), m(3), m(4), m(5), m(6),
        ));
    });

    test('without the debug passes no copies are drawn, even when they exist', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])]);
        const before = Array.from(assembleIndices(scene, store, OUTLINE));
        copies(store);

        expect(Array.from(assembleIndices(scene, store, OUTLINE))).toEqual(before);
    });
});

describe('addDebugStrokes', () => {
    test('copies only the strokes the passes draw, and reports when vertices were added', () => {
        const { store } = setup([group(10, [[0, 0]]), group(11, [[1, 200]])]);

        expect(addDebugStrokes(store, OUTLINE)).toBe(false);
        expect(store.strokeCopy(KIND_MATELESS, 0)).toBeUndefined();
        expect(addDebugStrokes(store, { ...OUTLINE, mateless: true })).toBe(true);
        expect(store.strokeCopy(KIND_MATELESS, 0)).toBeDefined();
        expect(store.strokeCopy(KIND_DEBUG_STROKE, 0)).toBeUndefined();
        expect(addDebugStrokes(store, { ...OUTLINE, mateless: true })).toBe(false);
        expect(addDebugStrokes(store, { ...OUTLINE, mateless: true, debugStrokes: true })).toBe(true);
        expect(store.strokeCopy(KIND_DEBUG_STROKE, 0)).toBeDefined();
    });
});

describe('silhouetteIndices', () => {
    test('fills plus whole outer strokes with the stroke, fills plus outer fringes without', () => {
        const { scene, store } = setup([group(10, [[0, 0], [1, 100]])]);
        const s = (id: number) => wholeStroke(store, id);
        const f = (id: number) => store.fringeIndices(id);

        expect(Array.from(silhouetteIndices(scene, store, 10, true))).toEqual(concat(
            store.fillIndices(0), store.fillIndices(1), s(0), s(2), s(3), s(4), s(5), s(6),
        ));
        expect(Array.from(silhouetteIndices(scene, store, 10, false))).toEqual(concat(
            store.fillIndices(0), store.fillIndices(1), f(0), f(2), f(3), f(4), f(5), f(6),
        ));
    });
});

describe('inner outline at sharp tips, judged against the piece', () => {
    const dir = (degrees: number): Point => ({
        x: Math.cos((degrees * Math.PI) / 180),
        y: Math.sin((degrees * Math.PI) / 180),
    });
    const along = (from: Point, degrees: number, length: number): Point => ({
        x: from.x + dir(degrees).x * length,
        y: from.y + dir(degrees).y * length,
    });

    function polylinePiece(edgePoints: Point[][]): Piece {
        const edges: Edge[] = edgePoints.map((points, id) => ({
            id,
            mateEdgeId: -1,
            matePieceId: -1,
            path: points.slice(1).map((p) => `L ${p.x} ${p.y}`).join(' '),
            start: points[0],
            end: points[points.length - 1],
        }));
        const all = edgePoints.flat();
        const xs = all.map((p) => p.x);
        const ys = all.map((p) => p.y);
        return {
            id: 0,
            edges,
            imageOffset: { x: 0, y: 0 },
            bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
        };
    }

    function arc(from: Point, heading: number, radius: number, turn: 1 | -1, length: number): Point[] {
        const points = [from];
        for (let s = 0.5; s <= length; s += 0.5) {
            const angle = (s / radius) * turn;
            const h = (heading * Math.PI) / 180;
            points.push({
                x: from.x + radius * (Math.sin(h + angle) - Math.sin(h)) * turn,
                y: from.y - radius * (Math.cos(h + angle) - Math.cos(h)) * turn,
            });
        }
        return points;
    }

    function distanceToLoops(loops: Point[][], x: number, y: number): number {
        let best = Infinity;
        for (const loop of loops) {
            for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
                const a = loop[j];
                const b = loop[i];
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const len2 = dx * dx + dy * dy;
                const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
                best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
            }
        }
        return best;
    }

    function expectTipDrawnWithinPiece(piece: Piece, radius: number, extent = OUTLINE_HALF_WIDTH, clippedTips = false): void {
        const { scene, store } = setup([group(10, [[0, 0]])], true, [piece]);
        const indices = assembleIndices(scene, store, { ...FILLS_ONLY, strokesOver: true, clippedTips });
        const data = store.vertices();
        const records = store.clipRecords().data;
        const F = MAIN_VERTEX_FLOATS;
        const A = MAIN_ATTRIBUTES;
        const vertex = (i: number): [number, number, number] => {
            const side = data[i * F + A.side.offsetFloats];
            return [
                data[i * F + A.position.offsetFloats] + data[i * F + A.normal.offsetFloats] * side * extent,
                data[i * F + A.position.offsetFloats + 1] + data[i * F + A.normal.offsetFloats + 1] * side * extent,
                side,
            ];
        };
        const triangles: { corners: number[]; tags: number[] }[] = [];
        for (let t = 0; t < indices.length; t += 3) {
            if (data[indices[t] * F + A.kind.offsetFloats] !== KIND_STROKE) continue;
            const corners = [...vertex(indices[t]), ...vertex(indices[t + 1]), ...vertex(indices[t + 2])];
            const near = Math.min(Math.hypot(corners[0], corners[1]), Math.hypot(corners[3], corners[4]), Math.hypot(corners[6], corners[7]));
            if (near >= radius + 50) continue;
            const tags = [data[indices[t] * F + A.imagePosition.offsetFloats], data[indices[t] * F + A.imagePosition.offsetFloats + 1]];
            triangles.push({ corners, tags: tags.filter((tag) => tag >= 0) });
        }
        const covered = (x: number, y: number): boolean => triangles.some(({ corners: [ax, ay, as, bx, by, bs, cx, cy, cs], tags }) => {
            const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
            if (Math.abs(det) < 1e-12) return false;
            const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
            const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
            const l3 = 1 - l1 - l2;
            if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9 || l1 * as + l2 * bs + l3 * cs > 1e-6) return false;
            return !tags.some((tag) => outsideCorner(records, tag, x, y, extent));
        });
        const { loops } = buildPieceFill(piece, 0.05);
        const margin = 0.05 * Math.max(1, extent);
        const step = Math.max(0.1, extent / 15);
        let inside = 0;
        let outside = 0;
        for (let x = -radius; x <= radius; x += step) {
            for (let y = -radius; y <= radius; y += step) {
                if (Math.hypot(x, y) > radius) continue;
                const d = distanceToLoops(loops, x, y);
                if (d < margin) continue;
                if (insideEvenOdd(loops, x, y)) {
                    if (d > extent - margin) continue;
                    inside++;
                    expect(covered(x, y), `inside at ${x.toFixed(2)},${y.toFixed(2)}`).toBe(true);
                } else {
                    outside++;
                    expect(covered(x, y), `outside at ${x.toFixed(2)},${y.toFixed(2)}`).toBe(false);
                }
            }
        }
        expect(inside).toBeGreaterThan(100);
        expect(outside).toBeGreaterThan(100);
    }

    const p = { x: 0, y: 0 };
    const straightTip = (angle: number): Piece => {
        const a = along(p, 0, 40);
        const b = along(p, angle, 40);
        return polylinePiece([[a, p], [p, b], [b, a]]);
    };
    const steppedTip = (stepAngle: number, neighborAngle: number): Piece => {
        const step = along(p, stepAngle, 0.05);
        const neighbor = along(step, neighborAngle, 40);
        const run = along(p, 0, 40);
        return polylinePiece([[run, p], [p, step, neighbor], [neighbor, run]]);
    };
    const TIP_PIECES: Record<string, { piece: () => Piece; radius: number }> = {
        'an edge that starts with a short hook keeps its outline along its run': {
            radius: 14,
            piece: () => {
                const hook = along(p, 106, 0.25);
                const run = along(hook, 129, 40);
                const neighbor = along(p, 146, 40);
                return polylinePiece([[neighbor, p], [p, hook, run], [run, neighbor]]);
            },
        },
        'an edge whose neighbor starts with a short stretch along it keeps its outline': {
            radius: 14,
            piece: () => {
                const kink = along(p, 0.8, 0.09);
                const neighbor = along(kink, 45, 40);
                const run = along(p, 0, 40);
                return polylinePiece([[run, p], [p, kink, neighbor], [neighbor, run]]);
            },
        },
        'a straight 20° tip is drawn up to the point and no further': { radius: 14, piece: () => straightTip(20) },
        'a straight 40° tip is drawn up to the point and no further': { radius: 14, piece: () => straightTip(40) },
        'a straight 75° tip is drawn up to the point and no further': { radius: 14, piece: () => straightTip(75) },
        'a tip whose neighbor starts with a tiny step outward still draws its point': { radius: 14, piece: () => steppedTip(-20, 30) },
        'a tip whose neighbor starts with a tiny step nearly sideways keeps its outline': { radius: 14, piece: () => steppedTip(-80, 75) },
        'a cusp between two arcs is drawn up to the point and no further': {
            radius: 12,
            piece: () => {
                const lower = arc(p, 0, 30, -1, 25);
                const upper = arc(p, 4, 30, 1, 25);
                const a = lower[lower.length - 1];
                const b = upper[upper.length - 1];
                return polylinePiece([[...lower].reverse(), upper, [b, a]]);
            },
        },
        'a short edge with two sharp ends is drawn within the piece': {
            radius: 14,
            piece: () => {
                const b = along(p, 0, 20);
                const apex = along(p, 40, 10 / Math.cos((40 * Math.PI) / 180));
                return polylinePiece([[p, b], [b, apex], [apex, p]]);
            },
        },
    };

    test.each(Object.keys(TIP_PIECES))('%s', (name) => {
        const { piece, radius } = TIP_PIECES[name];
        expectTipDrawnWithinPiece(piece(), radius);
    });

    test.each(Object.keys(TIP_PIECES).flatMap((name) => [0.25, 1.5, 6].map((extent) => [name, extent] as const)))(
        'with fragment-clipped tips, %s (extent %f)', (name, extent) => {
        const { piece, radius } = TIP_PIECES[name];
        expectTipDrawnWithinPiece(piece(), Math.max(radius, 4 * extent), extent, true);
    });

    test.each([6, 20])('with fragment-clipped tips, a cusp between two densely flattened arcs (extent %f)', (extent) => {
        const subdivide = (points: Point[], parts: number): Point[] => [points[0], ...points.slice(1).flatMap((b, i) => {
            const a = points[i];
            return Array.from({ length: parts }, (_, k) => ({ x: a.x + ((b.x - a.x) * (k + 1)) / parts, y: a.y + ((b.y - a.y) * (k + 1)) / parts }));
        })];
        const lower = subdivide(arc(p, 0, 30, -1, 45), 5);
        const upper = subdivide(arc(p, 4, 30, 1, 45), 5);
        const a = lower[lower.length - 1];
        const b = upper[upper.length - 1];
        expectTipDrawnWithinPiece(polylinePiece([[...lower].reverse(), upper, [b, a]]), 4 * extent, extent, true);
    });

    test('a sharp concave notch gets no inner tail', () => {
        const left = { x: -10, y: 30 };
        const right = { x: 10, y: 30 };
        const piece = polylinePiece([
            [left, p], [p, right], [right, { x: 30, y: 30 }], [{ x: 30, y: 30 }, { x: 30, y: -30 }],
            [{ x: 30, y: -30 }, { x: -30, y: -30 }], [{ x: -30, y: -30 }, { x: -30, y: 30 }], [{ x: -30, y: 30 }, left],
        ]);
        const { store } = setup([group(10, [[0, 0]])], true, [piece]);

        expect(store.cornersOf(0)!.endConvex).toBe(false);
        expect(store.strokeParts(0)!.endInnerTail).toHaveLength(0);
        expect(store.strokeParts(1)!.startInnerTail).toHaveLength(0);
    });

});
