import { describe, it, expect } from 'vitest';
import { stripBorderRing } from './strip-border-ring.js';
import type { GeneratedEdge, GeneratedPiece } from '../../model/types.js';

function edge(id: number, matePieceId: number, mateEdgeId: number, path = 'L1,0'): GeneratedEdge {
    return { id, matePieceId, mateEdgeId, path, start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
}
function piece(id: number, edges: GeneratedEdge[]): GeneratedPiece {
    return { id, edges, imageOffset: { x: 0, y: 0 } };
}

describe('stripBorderRing', () => {
    it('removes pieces that have a border edge and keeps the rest', () => {
        const p0 = piece(0, [edge(0, -1, -1), edge(1, 1, 10)]);
        const p1 = piece(1, [edge(10, 0, 1), edge(11, 2, 20)]);
        const p2 = piece(2, [edge(20, 1, 11), edge(21, 3, 30)]);
        const p3 = piece(3, [edge(30, 2, 21), edge(31, -1, -1)]);

        const { pieces } = stripBorderRing([p0, p1, p2, p3], []);

        expect(pieces.map((p) => p.id).sort((a, b) => a - b)).toEqual([1, 2]);
    });

    it('re-marks a survivor edge that pointed at a removed piece as a border edge', () => {
        const p0 = piece(0, [edge(0, -1, -1)]);
        const p1 = piece(1, [edge(10, 0, 0), edge(11, 2, 20)]);
        const p2 = piece(2, [edge(20, 1, 11)]);

        const { pieces } = stripBorderRing([p0, p1, p2], []);

        const survivor = pieces.find((p) => p.id === 1)!;
        const exposed = survivor.edges.find((e) => e.id === 10)!;
        expect(exposed.matePieceId).toBe(-1);
        expect(exposed.mateEdgeId).toBe(-1);
        expect(exposed.path).toBe('L1,0');
        expect(survivor.edges.find((e) => e.id === 11)!.matePieceId).toBe(2);
    });

    it('reconciles autoGroups: drops removed pieces and emptied groups but keeps every survivor in a group', () => {
        const p0 = piece(0, [edge(0, -1, -1)]);
        const p1 = piece(1, [edge(10, 0, 0), edge(11, 2, 20)]);
        const p2 = piece(2, [edge(20, 1, 11), edge(21, 3, 30)]);
        const p3 = piece(3, [edge(30, 2, 21), edge(31, 2, 22)]);
        const groups = [
            { id: 0, pieceIds: [0, 1] },
            { id: 1, pieceIds: [2, 3] },
        ];
        const { pieces, autoGroups } = stripBorderRing([p0, p1, p2, p3], groups);
        expect(pieces.map((p) => p.id).sort((a, b) => a - b)).toEqual([1, 2, 3]);
        expect(autoGroups).toEqual([
            { id: 0, pieceIds: [1] },
            { id: 1, pieceIds: [2, 3] },
        ]);
    });

    it('drops a group whose pieces were all removed', () => {
        const p0 = piece(0, [edge(0, -1, -1)]);
        const p1 = piece(1, [edge(10, 2, 20)]);
        const p2 = piece(2, [edge(20, 1, 10)]);
        const groups = [
            { id: 0, pieceIds: [0] },
            { id: 1, pieceIds: [1] },
            { id: 2, pieceIds: [2] },
        ];
        const { autoGroups } = stripBorderRing([p0, p1, p2], groups);
        expect(autoGroups).toEqual([
            { id: 1, pieceIds: [1] },
            { id: 2, pieceIds: [2] },
        ]);
    });

    it('is a no-op on a graph with no border edges', () => {
        const p1 = piece(1, [edge(10, 2, 20)]);
        const p2 = piece(2, [edge(20, 1, 10)]);
        const { pieces } = stripBorderRing([p1, p2], []);
        expect(pieces.map((p) => p.id).sort((a, b) => a - b)).toEqual([1, 2]);
    });
});
