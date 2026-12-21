import { describe, it, expect } from 'vitest';
import { autoGroupSmallPieces } from './auto-group.js';
import type { AutoGroupContext } from './auto-group.js';

describe('autoGroupSmallPieces', () => {
    it('returns a single group per piece when no piece is below threshold', () => {
        const ctx = makeCtx(
            [{ id: 0, area: 100 }, { id: 1, area: 100 }, { id: 2, area: 100 }],
            [[0, 1], [1, 2]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        expect(groups).toHaveLength(3);
        for (const g of groups) {
            expect(g.pieceIds).toHaveLength(1);
        }
    });

    it('groups a small piece with its largest neighbour', () => {
        const ctx = makeCtx(
            [{ id: 0, area: 100 }, { id: 1, area: 5 }, { id: 2, area: 200 }],
            [[0, 1], [1, 2]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        expect(groups).toHaveLength(2);
        const grouped = groups.find(g => g.pieceIds.includes(1))!;
        expect(grouped.pieceIds).toContain(2);
        expect(grouped.pieceIds).not.toContain(0);
    });

    it('tie-breaks by lowest piece id when neighbours are equal', () => {
        const ctx = makeCtx(
            [{ id: 0, area: 100 }, { id: 1, area: 5 }, { id: 2, area: 100 }],
            [[0, 1], [1, 2]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        const grouped = groups.find(g => g.pieceIds.includes(1))!;
        expect(grouped.pieceIds).toContain(0);
        expect(grouped.pieceIds).not.toContain(2);
    });

    it('cascades: two adjacent tiny pieces collapse into one neighbour', () => {
        const ctx = makeCtx(
            [{ id: 0, area: 100 }, { id: 1, area: 5 }, { id: 2, area: 5 }, { id: 3, area: 100 }],
            [[0, 1], [1, 2], [2, 3]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        expect(groups).toHaveLength(2);
    });

    it('processes pieces in ascending area order so a tiny piece joins before a bigger small piece picks', () => {
        const ctx = makeCtx(
            [{ id: 0, area: 20 }, { id: 1, area: 10 }, { id: 2, area: 100 }],
            [[0, 1], [0, 2]],
        );
        const groups = autoGroupSmallPieces(ctx, 25);
        expect(groups.map(g => g.pieceIds).sort((x, y) => x[0] - y[0])).toEqual([[0, 1], [2]]);
    });

    it('processes equal-area pieces in ascending id order whatever order they arrive in, so a regenerated share link or save groups its small pieces the same way', () => {
        const ctx = makeCtx(
            [{ id: 3, area: 100 }, { id: 2, area: 10 }, { id: 1, area: 10 }, { id: 0, area: 100 }],
            [[0, 1], [1, 2], [2, 3]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        expect(groups.map(g => g.pieceIds).sort((x, y) => x[0] - y[0])).toEqual([[0, 1, 2], [3]]);
    });

    it('names each group by its lowest piece id because the lowest root wins every union', () => {
        const ctx = makeCtx(
            [{ id: 0, area: 100 }, { id: 1, area: 5 }, { id: 2, area: 200 }],
            [[0, 1], [1, 2]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        expect(groups.map(g => g.id).sort((x, y) => x - y)).toEqual([0, 1]);
        expect(groups.find(g => g.pieceIds.includes(2))!.id).toBe(1);
    });

    it('lists each group\'s piece ids ascending whatever order the pieces arrive in', () => {
        const ctx = makeCtx(
            [{ id: 3, area: 100 }, { id: 2, area: 5 }, { id: 1, area: 5 }, { id: 0, area: 100 }],
            [[0, 1], [1, 2], [2, 3]],
        );
        const groups = autoGroupSmallPieces(ctx, 50);
        for (const g of groups) {
            expect(g.pieceIds).toEqual([...g.pieceIds].sort((x, y) => x - y));
        }
        expect(groups.some(g => g.pieceIds.length > 1)).toBe(true);
    });
});

function makeCtx(
    pieces: { id: number; area: number }[],
    edges: [number, number][],
): AutoGroupContext {
    const areasPx2 = new Map(pieces.map(p => [p.id, p.area]));
    const neighbours = new Map<number, Set<number>>();
    for (const p of pieces) neighbours.set(p.id, new Set());
    for (const [a, b] of edges) {
        neighbours.get(a)!.add(b);
        neighbours.get(b)!.add(a);
    }
    return {
        pieceIds: pieces.map(p => p.id),
        areasPx2,
        neighbours,
    };
}
