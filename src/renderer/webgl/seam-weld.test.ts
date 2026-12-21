import { beforeAll, describe, expect, test } from 'vitest';
import { runGeneration } from '../../game/generation-core.js';
import { finalizePieceGeometry } from '../../model/finalize-geometry.js';
import type { Edge, Piece, Point } from '../../model/types.js';
import { generateProceduralPuzzle } from '../../puzzle/procedural-generator.js';
import { preloadTracedTabGenerator } from '../../puzzle/topology/traced-tab-loader.js';
import { GEOMETRY_PRECISION_DECIMALS } from '../../model/quantize-geometry.js';
import { makePiece } from '../../test-helpers/fixtures.js';
import { buildPieceFill, FLATTEN_TOLERANCE_WORLD, type PieceMesh } from './piece-mesh.js';
import { SEAM_WELD_TOLERANCE, weldSeams } from './seam-weld.js';

type Mates = Record<number, [pieceId: number, edgeId: number]>;

function quad(id: number, home: Point, corners: Point[], mates: Mates = {}, extra: Record<number, Point[]> = {}): Piece {
    const edges: Edge[] = corners.map((start, k) => {
        const end = corners[(k + 1) % 4];
        const mid = extra[k] ?? [{ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }];
        const [matePieceId, mateEdgeId] = mates[k] ?? [-1, -1];
        const path = [...mid, end].map((p) => `L ${p.x} ${p.y}`).join(' ');
        return { id: 10 * id + k, mateEdgeId, matePieceId, path, start, end };
    });
    return makePiece({ id, edges, imageOffset: { x: -home.x, y: -home.y } });
}

const SQUARE = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

function shifted(corners: Point[], indexes: number[], dx: number): Point[] {
    return corners.map((p, i) => (indexes.includes(i) ? { x: p.x + dx, y: p.y } : p));
}

function meshesOf(pieces: Piece[]): PieceMesh[] {
    return pieces.map((piece) => buildPieceFill(piece, FLATTEN_TOLERANCE_WORLD));
}

function weldedAt(welded: Map<number, Float32Array>, mesh: PieceMesh, local: Point): [number, number] {
    const v = mesh.fillVerticesLocal;
    for (let i = 0; i < v.length; i += 2) {
        if (v[i] === Math.fround(local.x) && v[i + 1] === Math.fround(local.y)) {
            const positions = welded.get(mesh.pieceId)!;
            return [positions[i], positions[i + 1]];
        }
    }
    throw new Error(`piece ${mesh.pieceId} has no fill vertex at ${local.x},${local.y}`);
}

function pair(offsetB: number): Piece[] {
    return [
        quad(0, { x: 0, y: 0 }, SQUARE, { 1: [1, 13] }),
        quad(1, { x: 100, y: 0 }, shifted(SQUARE, [0, 3], offsetB), { 3: [0, 1] }),
    ];
}

function expectSeamsBitIdentical(pieces: Piece[]): void {
    const meshes = meshesOf(pieces);
    const welded = weldSeams(pieces, meshes);
    const meshById = new Map(meshes.map((mesh) => [mesh.pieceId, mesh]));
    let compared = 0;
    for (const mesh of meshes) {
        const piece = pieces.find((p) => p.id === mesh.pieceId)!;
        for (const outline of mesh.edgeOutlines) {
            const edge = piece.edges.find((e) => e.id === outline.edgeId)!;
            if (edge.mateEdgeId < 0) continue;
            const mateMesh = meshById.get(edge.matePieceId)!;
            const mate = mateMesh.edgeOutlines.find((o) => o.edgeId === edge.mateEdgeId)!;
            expect(mate.polyline).toHaveLength(outline.polyline.length);
            const reversed = [...mate.polyline].reverse();
            outline.polyline.forEach((point, i) => {
                expect(weldedAt(welded, mesh, point)).toEqual(weldedAt(welded, mateMesh, reversed[i]));
                compared++;
            });
        }
    }
    expect(compared).toBeGreaterThan(1000);
}

describe('weldSeams', () => {
    beforeAll(() => preloadTracedTabGenerator());

    test('welds a seam whose stored geometry differs at the 0.01 level', () => {
        const pieces = pair(0.01);
        const meshes = meshesOf(pieces);
        const welded = weldSeams(pieces, meshes);
        for (const y of [0, 50, 100]) {
            const a = weldedAt(welded, meshes[0], { x: 100, y });
            expect(weldedAt(welded, meshes[1], { x: 0.01, y })).toEqual(a);
            expect(a).toEqual([100, y]);
        }
    });

    test('the weld tolerance exceeds one quantum of stored path geometry, so mates that disagree by a quantum plus rounding still weld', () => {
        expect(SEAM_WELD_TOLERANCE).toBeGreaterThan(10 ** -GEOMETRY_PRECISION_DECIMALS);
    });

    test('welds a seam on the 8,192-unit image edge that share links allow, along x', () => {
        const pieces = [
            quad(0, { x: 8092, y: 0 }, SQUARE, { 1: [1, 13] }),
            quad(1, { x: 8192, y: 0 }, shifted(SQUARE, [0, 3], 0.01), { 3: [0, 1] }),
        ];
        const meshes = meshesOf(pieces);
        const welded = weldSeams(pieces, meshes);
        for (const y of [0, 50, 100]) {
            expect(weldedAt(welded, meshes[1], { x: 0.01, y })).toEqual(weldedAt(welded, meshes[0], { x: 100, y }));
        }
    });

    test('welds a seam on the 8,192-unit image edge that share links allow, along y', () => {
        const top = [{ x: 0, y: 0.01 }, { x: 100, y: 0.01 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
        const pieces = [
            quad(0, { x: 0, y: 8092 }, SQUARE, { 2: [1, 10] }),
            quad(1, { x: 0, y: 8192 }, top, { 0: [0, 2] }),
        ];
        const meshes = meshesOf(pieces);
        const welded = weldSeams(pieces, meshes);
        for (const x of [0, 50, 100]) {
            expect(weldedAt(welded, meshes[1], { x, y: 0.01 })).toEqual(weldedAt(welded, meshes[0], { x, y: 100 }));
        }
    });

    test('leaves points further apart than the tolerance alone', () => {
        const pieces = pair(0.05);
        const meshes = meshesOf(pieces);
        const welded = weldSeams(pieces, meshes);
        for (const y of [0, 50, 100]) {
            expect(weldedAt(welded, meshes[1], { x: 0.05, y })).toEqual([Math.fround(100.05), y]);
        }
    });

    test('non-seam vertices get their own image-frame position', () => {
        const pieces = pair(0.01);
        const meshes = meshesOf(pieces);
        const welded = weldSeams(pieces, meshes);
        expect(weldedAt(welded, meshes[1], { x: 100, y: 50 })).toEqual([200, 50]);
        expect(weldedAt(welded, meshes[0], { x: 50, y: 0 })).toEqual([50, 0]);
    });

    test('gives all pieces at a four-piece junction one value', () => {
        const pieces = [
            quad(0, { x: 0, y: 0 }, SQUARE, { 1: [1, 13], 2: [2, 20] }),
            quad(1, { x: 100, y: 0 }, shifted(SQUARE, [3], 0.004), { 3: [0, 1], 2: [3, 30] }),
            quad(2, { x: 0, y: 100 }, shifted(SQUARE, [1], 0.008), { 0: [0, 2], 1: [3, 33] }),
            quad(3, { x: 100, y: 100 }, shifted(SQUARE, [0], 0.012), { 0: [1, 12], 3: [2, 21] }),
        ];
        const meshes = meshesOf(pieces);
        const welded = weldSeams(pieces, meshes);
        const center = [
            weldedAt(welded, meshes[0], { x: 100, y: 100 }),
            weldedAt(welded, meshes[1], { x: 0.004, y: 100 }),
            weldedAt(welded, meshes[2], { x: 100.008, y: 0 }),
            weldedAt(welded, meshes[3], { x: 0.012, y: 0 }),
        ];
        for (const value of center) expect(value).toEqual([100, 100]);
    });

    test('matches every seam of a generated puzzle bit for bit', () => {
        expectSeamsBitIdentical(finalizePieceGeometry(generateProceduralPuzzle(8, 6, { width: 1080, height: 722 }, 7)));
    });

    test('matches every seam bit for bit where a seam point lies within the tolerance of a neighboring point', () => {
        const { pieces } = runGeneration({
            cutStyle: 'wavy',
            gridSize: { cols: 16, rows: 12 },
            imageSize: { width: 1080, height: 722 },
            seed: 20,
            tabDebug: false,
            wavyConfig: { traceSetVersion: 2 },
        });
        expectSeamsBitIdentical(pieces);
    });

    test('skips pieces without a fill', () => {
        const [a, b] = pair(0.01);
        const meshes = [buildPieceFill(a, FLATTEN_TOLERANCE_WORLD), buildPieceFill(b, FLATTEN_TOLERANCE_WORLD, false)];
        const welded = weldSeams([a, b], meshes);
        expect(welded.has(1)).toBe(false);
        expect(weldedAt(welded, meshes[0], { x: 100, y: 50 })).toEqual([100, 50]);
    });

    test('neither hangs nor welds on huge or non-finite coordinates', () => {
        const values = [1e20, 0, Infinity, 5, NaN, 1, -1e300, 2];
        const pieces = [0, 1].map((id) => makePiece({ id }));
        const meshes = pieces.map((piece) => ({ pieceId: piece.id, fillVerticesLocal: Float32Array.from(values) }) as unknown as PieceMesh);
        const welded = weldSeams(pieces, meshes);
        for (const id of [0, 1]) expect(Array.from(welded.get(id)!)).toEqual(Array.from(Float32Array.from(values)));
    });

    test('stays fast and leaves vertices alone when a whole puzzle sits far outside the image', () => {
        const generated = finalizePieceGeometry(generateProceduralPuzzle(16, 12, { width: 1080, height: 722 }, 2));
        const pieces = generated.map((piece) => ({ ...piece, imageOffset: { x: piece.imageOffset.x - 1e7, y: piece.imageOffset.y - 1e7 } }));
        const meshes = meshesOf(pieces);
        const start = performance.now();
        const welded = weldSeams(pieces, meshes);
        expect(performance.now() - start).toBeLessThan(1000);
        const [mesh] = meshes;
        const own = Float32Array.from(mesh.fillVerticesLocal, (v, i) => v - (i % 2 === 0 ? pieces[0].imageOffset.x : pieces[0].imageOffset.y));
        expect(Array.from(welded.get(mesh.pieceId)!)).toEqual(Array.from(own));
    });

    test('stays fast when one piece crowds a cell', () => {
        const count = 40000;
        const pieces = [0, 1].map((id) => makePiece({ id }));
        const crowd = (x: number) => Float32Array.from({ length: 2 * count }, (_, i) => (i % 2 === 0 ? x : 0.1) + (i % 7) * 1e-4);
        const meshes = [crowd(0.1), crowd(0.2)].map((fillVerticesLocal, pieceId) => ({ pieceId, fillVerticesLocal }) as unknown as PieceMesh);
        const start = performance.now();
        weldSeams(pieces, meshes);
        expect(performance.now() - start).toBeLessThan(1000);
    });

    describe('a mate behind other vertices of its cell', () => {
        function probeAfterDecoys(decoys: number): number[] {
            const pieces = [0, 1].map((id) => makePiece({ id }));
            const first = [10, 10];
            for (let k = 0; k < decoys; k++) first.push(10.1 + (k % 100) * 1e-4, 10.1 + Math.floor(k / 100) * 1e-4);
            const meshes = [first, [10.01, 10]].map((values, pieceId) => ({ pieceId, fillVerticesLocal: Float32Array.from(values) }) as unknown as PieceMesh);
            return Array.from(weldSeams(pieces, meshes).get(1)!);
        }

        test('is still found behind 64 of them, more than the 25 or so a real puzzle walks', () => {
            expect(probeAfterDecoys(64)).toEqual([10, 10]);
        });

        test('is given up on behind 1,024 of them, so crafted geometry crowding one cell stays linear', () => {
            expect(probeAfterDecoys(1024)).toEqual([Math.fround(10.01), 10]);
        });
    });

    test('never welds two vertices of the same piece', () => {
        const piece = quad(0, { x: 0, y: 0 }, SQUARE, { 1: [9, 93] }, { 1: [{ x: 100, y: 50 }, { x: 100, y: 50.01 }] });
        const meshes = meshesOf([piece]);
        const welded = weldSeams([piece], meshes);
        expect(weldedAt(welded, meshes[0], { x: 100, y: 50 })).toEqual([100, 50]);
        expect(weldedAt(welded, meshes[0], { x: 100, y: 50.01 })).toEqual([100, Math.fround(50.01)]);
    });
});
