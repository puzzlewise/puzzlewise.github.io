import { describe, it, expect } from 'vitest';
import { composePuzzle } from './compose.js';
import type { PieceDefinition } from './types.js';
import { buildShape } from '../../test-helpers/build-shape.js';

function make2x2PieceDefs(): PieceDefinition[] {
    let nextId = 0;

    const h00_1 = nextId++; const h00_2 = nextId++;
    const h01_1 = nextId++; const h01_2 = nextId++;
    const v00_1 = nextId++; const v00_2 = nextId++;
    const v10_1 = nextId++; const v10_2 = nextId++;
    const borders = Array.from({ length: 8 }, () => nextId++);

    return [
        {
            id: 0,
            edges: [
                { id: borders[0], start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: -1, matePieceId: -1 },
                { id: v00_1, start: { x: 100, y: 0 }, end: { x: 100, y: 100 }, mateEdgeId: v00_2, matePieceId: 1, sharedEdgeKey: 'v_0_0', isFirstSide: true },
                { id: h00_1, start: { x: 100, y: 100 }, end: { x: 0, y: 100 }, mateEdgeId: h00_2, matePieceId: 2, sharedEdgeKey: 'h_0_0', isFirstSide: true },
                { id: borders[1], start: { x: 0, y: 100 }, end: { x: 0, y: 0 }, mateEdgeId: -1, matePieceId: -1 },
            ],
            imageOffset: { x: 0, y: 0 },
        },
        {
            id: 1,
            edges: [
                { id: borders[2], start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: -1, matePieceId: -1 },
                { id: borders[3], start: { x: 100, y: 0 }, end: { x: 100, y: 100 }, mateEdgeId: -1, matePieceId: -1 },
                { id: h01_1, start: { x: 100, y: 100 }, end: { x: 0, y: 100 }, mateEdgeId: h01_2, matePieceId: 3, sharedEdgeKey: 'h_0_1', isFirstSide: true },
                { id: v00_2, start: { x: 0, y: 100 }, end: { x: 0, y: 0 }, mateEdgeId: v00_1, matePieceId: 0, sharedEdgeKey: 'v_0_0', isFirstSide: false },
            ],
            imageOffset: { x: -100, y: 0 },
        },
        {
            id: 2,
            edges: [
                { id: h00_2, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: h00_1, matePieceId: 0, sharedEdgeKey: 'h_0_0', isFirstSide: false },
                { id: v10_1, start: { x: 100, y: 0 }, end: { x: 100, y: 100 }, mateEdgeId: v10_2, matePieceId: 3, sharedEdgeKey: 'v_1_0', isFirstSide: true },
                { id: borders[4], start: { x: 100, y: 100 }, end: { x: 0, y: 100 }, mateEdgeId: -1, matePieceId: -1 },
                { id: borders[5], start: { x: 0, y: 100 }, end: { x: 0, y: 0 }, mateEdgeId: -1, matePieceId: -1 },
            ],
            imageOffset: { x: 0, y: -100 },
        },
        {
            id: 3,
            edges: [
                { id: h01_2, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: h01_1, matePieceId: 1, sharedEdgeKey: 'h_0_1', isFirstSide: false },
                { id: borders[6], start: { x: 100, y: 0 }, end: { x: 100, y: 100 }, mateEdgeId: -1, matePieceId: -1 },
                { id: borders[7], start: { x: 100, y: 100 }, end: { x: 0, y: 100 }, mateEdgeId: -1, matePieceId: -1 },
                { id: v10_2, start: { x: 0, y: 100 }, end: { x: 0, y: 0 }, mateEdgeId: v10_1, matePieceId: 2, sharedEdgeKey: 'v_1_0', isFirstSide: false },
            ],
            imageOffset: { x: -100, y: -100 },
        },
    ];
}

describe('composePuzzle', () => {
    const pieceDefs = make2x2PieceDefs();

    it('produces the correct number of pieces', () => {
        const pieces = composePuzzle(pieceDefs);
        expect(pieces).toHaveLength(4);
    });

    it('each piece has 4 edges', () => {
        const pieces = composePuzzle(pieceDefs);
        for (const piece of pieces) {
            expect(piece.edges).toHaveLength(4);
        }
    });

    it('preserves piece IDs', () => {
        const pieces = composePuzzle(pieceDefs);
        expect(pieces.map(p => p.id).sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    });

    it('preserves imageOffset', () => {
        const pieces = composePuzzle(pieceDefs);
        const p0 = pieces.find(p => p.id === 0)!;
        expect(p0.imageOffset).toEqual({ x: 0, y: 0 });
        const p3 = pieces.find(p => p.id === 3)!;
        expect(p3.imageOffset).toEqual({ x: -100, y: -100 });
    });

    it('border edges are straight lines', () => {
        const pieces = composePuzzle(pieceDefs);
        const p0 = pieces.find(p => p.id === 0)!;
        const topEdge = p0.edges[0];
        expect(topEdge.mateEdgeId).toBe(-1);
        expect(topEdge.path).toMatch(/^L /);
    });

    it('mate relationships are bidirectional', () => {
        const pieces = composePuzzle(pieceDefs);
        const edgeMap = new Map<number, { pieceId: number; edge: typeof pieces[0]['edges'][0] }>();
        for (const piece of pieces) {
            for (const edge of piece.edges) {
                edgeMap.set(edge.id, { pieceId: piece.id, edge });
            }
        }

        for (const piece of pieces) {
            for (const edge of piece.edges) {
                if (edge.mateEdgeId !== -1) {
                    const mate = edgeMap.get(edge.mateEdgeId);
                    expect(mate).toBeTruthy();
                    expect(mate!.edge.mateEdgeId).toBe(edge.id);
                    expect(mate!.pieceId).toBe(edge.matePieceId);
                }
            }
        }
    });

    it('draws every edge as a straight line when no edge carries curve points', () => {
        for (const piece of composePuzzle(pieceDefs)) {
            for (const edge of piece.edges) {
                expect(edge.path).toMatch(/^L \S+ \S+$/);
            }
        }
    });

    it('draws an edge with curve points as a polyline through them and carries them over', () => {
        const curvePoints = [{ x: 0, y: 0 }, { x: 50, y: 8 }, { x: 100, y: 0 }];
        const [piece] = composePuzzle([{
            id: 0,
            edges: [{ id: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: -1, matePieceId: -1, curvePoints }],
            imageOffset: { x: 0, y: 0 },
        }]);
        expect(piece.edges[0].path).toBe('L 50 8 L 100 0');
        expect(piece.edges[0].curvePoints).toEqual(curvePoints);
    });

    it('keeps the mate of an edge with a shared key', () => {
        const p0 = composePuzzle(pieceDefs).find(p => p.id === 0)!;
        const rightEdge = p0.edges[1];
        expect(rightEdge.mateEdgeId).toBe(pieceDefs[0].edges[1].mateEdgeId);
        expect(rightEdge.matePieceId).toBe(1);
    });

    it('gives an edge without a shared key no mate', () => {
        const [piece] = composePuzzle([{
            id: 0,
            edges: [{ id: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: 7, matePieceId: 3 }],
            imageOffset: { x: 0, y: 0 },
        }]);
        expect(piece.edges[0]).toMatchObject({ mateEdgeId: -1, matePieceId: -1 });
    });

    describe('multi-loop pieces', () => {
        it('emits multi-subpath SVG when consecutive edges break the end→start chain', () => {
            const twoLoopPieceDefs: PieceDefinition[] = [{
                id: 0,
                edges: [
                    { id: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, mateEdgeId: -1, matePieceId: -1 },
                    { id: 1, start: { x: 100, y: 0 }, end: { x: 100, y: 100 }, mateEdgeId: -1, matePieceId: -1 },
                    { id: 2, start: { x: 100, y: 100 }, end: { x: 0, y: 100 }, mateEdgeId: -1, matePieceId: -1 },
                    { id: 3, start: { x: 0, y: 100 }, end: { x: 0, y: 0 }, mateEdgeId: -1, matePieceId: -1 },
                    { id: 4, start: { x: 40, y: 40 }, end: { x: 60, y: 40 }, mateEdgeId: -1, matePieceId: -1 },
                    { id: 5, start: { x: 60, y: 40 }, end: { x: 50, y: 60 }, mateEdgeId: -1, matePieceId: -1 },
                    { id: 6, start: { x: 50, y: 60 }, end: { x: 40, y: 40 }, mateEdgeId: -1, matePieceId: -1 },
                ],
                imageOffset: { x: 0, y: 0 },
            }];

            const pieces = composePuzzle(twoLoopPieceDefs);
            expect(pieces).toHaveLength(1);
            expect(buildShape(pieces[0].edges)).toMatch(/M.*Z.*M.*Z/);
        });
    });
});
