import { describe, it, expect, expectTypeOf } from 'vitest';
import {
    addGroup,
    getBorderEdges,
    getGroupForPiece,
    getMateEdge,
    getWorldPosition,
    localToWorld,
    moveGroup,
    normalizeDegrees,
    replaceGroups,
    rotatePoint,
    signedAngularDelta,
} from './helpers.js';
import type { Edge, GameState, Piece, PieceGroup } from './types.js';
import { makeGameState } from '../test-helpers/fixtures.js';
import { computePieceBounds } from './derive.js';

function edge(
    id: number,
    mateEdgeId = -1,
    matePieceId = -1,
): Edge {
    return {
        id,
        mateEdgeId,
        matePieceId,
        path: 'L 10 0',
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
    };
}

function piece(id: number, edges: Edge[]): Piece {
    return {
        id,
        edges,
        imageOffset: { x: 0, y: 0 },
        bounds: computePieceBounds({ edges }),
    };
}

function group(id: number, pieceIds: number[]): PieceGroup {
    const pieces = new Map(pieceIds.map((pid) => [pid, { x: 0, y: 0 }]));
    return { id, pieces, position: { x: 0, y: 0 }, rotation: 0 };
}

describe('getMateEdge', () => {
    it('returns undefined for a border edge', () => {
        const p = piece(0, [edge(0)]);
        const state = makeGameState({ pieces: [p] });
        const result = getMateEdge(p, p.edges[0], state);
        expect(result).toBeUndefined();
    });

    it('returns the mate piece and edge for a connected edge', () => {
        const e1 = edge(0, 1, 1);
        const e2 = edge(1, 0, 0);
        const p0 = piece(0, [e1]);
        const p1 = piece(1, [e2]);

        const result = getMateEdge(p0, e1, makeGameState({ pieces: [p0, p1] }));

        expect(result).toBeDefined();
        expect(result!.piece.id).toBe(1);
        expect(result!.edge.id).toBe(1);
    });

    it('throws if mate piece is not found', () => {
        const e1 = edge(0, 1, 99);
        const p0 = piece(0, [e1]);

        expect(() => getMateEdge(p0, e1, makeGameState({ pieces: [p0] }))).toThrow(
            'Piece 99 not found',
        );
    });

    it('throws if mate edge is not found on the mate piece', () => {
        const e1 = edge(0, 99, 1);
        const p0 = piece(0, [e1]);
        const p1 = piece(1, [edge(2)]);

        expect(() =>
            getMateEdge(p0, e1, makeGameState({ pieces: [p0, p1] })),
        ).toThrow('Mate edge 99 not found on piece 1');
    });
});

describe('getGroupForPiece', () => {
    it('finds the group containing a piece', () => {
        const g1 = group(0, [0, 1]);
        const g2 = group(1, [2, 3]);
        const state = makeGameState({ groups: [g1, g2] });

        expect(getGroupForPiece(state, 0).id).toBe(0);
        expect(getGroupForPiece(state, 2).id).toBe(1);
        expect(getGroupForPiece(state, 3).id).toBe(1);
    });

    it('throws if piece is not in any group', () => {
        const g1 = group(0, [0, 1]);
        const state = makeGameState({ groups: [g1] });

        expect(() => getGroupForPiece(state, 99)).toThrow(
            'Piece 99 is not in any group',
        );
    });
});

describe('moveGroup', () => {
    it('moves a group by the given delta', () => {
        const g = group(0, [0]);
        g.position = { x: 100, y: 200 };

        moveGroup(g, { x: 15, y: -10 });

        expect(g.position).toEqual({ x: 115, y: 190 });
    });

    it('handles zero delta', () => {
        const g = group(0, [0]);
        g.position = { x: 50, y: 50 };

        moveGroup(g, { x: 0, y: 0 });

        expect(g.position).toEqual({ x: 50, y: 50 });
    });

    it('accumulates multiple moves', () => {
        const g = group(0, [0]);
        g.position = { x: 0, y: 0 };

        moveGroup(g, { x: 10, y: 20 });
        moveGroup(g, { x: 5, y: -3 });

        expect(g.position).toEqual({ x: 15, y: 17 });
    });
});

describe('getBorderEdges', () => {
    it('returns edges whose mates are in a different group', () => {
        const e1 = edge(0, 1, 1);
        const e2 = edge(1, 0, 0);
        const p0 = piece(0, [e1]);
        const p1 = piece(1, [e2]);
        const g1 = group(0, [0]);
        const g2 = group(1, [1]);

        const borders = getBorderEdges(
            g1,
            makeGameState({ pieces: [p0, p1], groups: [g1, g2] }),
        );

        expect(borders).toHaveLength(1);
        expect(borders[0].piece.id).toBe(0);
        expect(borders[0].edge.id).toBe(0);
        expect(borders[0].matePiece.id).toBe(1);
        expect(borders[0].mateEdge.id).toBe(1);
        expect(borders[0].mateGroup.id).toBe(1);
    });

    it('excludes edges whose mates are in the same group', () => {
        const e1 = edge(0, 1, 1);
        const e2 = edge(1, 0, 0);
        const p0 = piece(0, [e1]);
        const p1 = piece(1, [e2]);
        const g1 = group(0, [0, 1]);

        const borders = getBorderEdges(
            g1,
            makeGameState({ pieces: [p0, p1], groups: [g1] }),
        );

        expect(borders).toHaveLength(0);
    });

    it('excludes border edges of the puzzle (no mate)', () => {
        const borderEdge = edge(0);
        const p0 = piece(0, [borderEdge]);
        const g1 = group(0, [0]);

        const borders = getBorderEdges(
            g1,
            makeGameState({ pieces: [p0], groups: [g1] }),
        );

        expect(borders).toHaveLength(0);
    });

    it('returns multiple border edges from different pieces in the group', () => {
        const e0 = edge(0, 4, 2);
        const e1 = edge(1, 5, 3);
        const e2 = edge(2);
        const e3 = edge(3);
        const e4 = edge(4, 0, 0);
        const e5 = edge(5, 1, 1);

        const p0 = piece(0, [e0, e2]);
        const p1 = piece(1, [e1, e3]);
        const p2 = piece(2, [e4]);
        const p3 = piece(3, [e5]);

        const gA = group(0, [0, 1]);
        const gB = group(1, [2, 3]);

        const borders = getBorderEdges(
            gA,
            makeGameState({ pieces: [p0, p1, p2, p3], groups: [gA, gB] }),
        );

        expect(borders).toHaveLength(2);
        expect(borders.map((b) => b.piece.id).sort((a, b) => a - b)).toEqual([0, 1]);
    });
});

describe('rotatePoint (degrees)', () => {
    it('handles the four canonical quarter-turn angles', () => {
        const p = { x: 1, y: 0 };
        expect(rotatePoint(p, 0)).toEqual({ x: 1, y: 0 });
        const at90 = rotatePoint(p, 90);
        expect(at90.x).toBeCloseTo(0);
        expect(at90.y).toBeCloseTo(1);
        const at180 = rotatePoint(p, 180);
        expect(at180.x).toBeCloseTo(-1);
        expect(at180.y).toBeCloseTo(0);
        const at270 = rotatePoint(p, 270);
        expect(at270.x).toBeCloseTo(0);
        expect(at270.y).toBeCloseTo(-1);
    });

    it('handles non-quarter-turn angles', () => {
        const p = { x: 1, y: 0 };
        const r = rotatePoint(p, 47);
        expect(r.x).toBeCloseTo(0.6820, 3);
        expect(r.y).toBeCloseTo(0.7314, 3);
    });

    it('handles negative and >360° inputs (no normalization needed at this layer)', () => {
        const p = { x: 1, y: 0 };
        const a = rotatePoint(p, -90);
        const b = rotatePoint(p, 270);
        expect(a.x).toBeCloseTo(b.x);
        expect(a.y).toBeCloseTo(b.y);
    });
});

describe('localToWorld', () => {
    it('translates by group position when rotation is 0', () => {
        const g: PieceGroup = {
            id: 1,
            pieces: new Map(),
            position: { x: 100, y: 200 },
            rotation: 0,
        };
        expect(localToWorld({ x: 10, y: 20 }, g)).toEqual({ x: 110, y: 220 });
    });

    it('rotates around the group origin before translating', () => {
        const g: PieceGroup = {
            id: 1,
            pieces: new Map(),
            position: { x: 100, y: 200 },
            rotation: 90,
        };
        expect(localToWorld({ x: 10, y: 0 }, g)).toEqual({ x: 100, y: 210 });
    });

    it('handles 180° rotation', () => {
        const g: PieceGroup = {
            id: 1,
            pieces: new Map(),
            position: { x: 50, y: 50 },
            rotation: 180,
        };
        expect(localToWorld({ x: 10, y: 5 }, g)).toEqual({ x: 40, y: 45 });
    });
});

describe('getWorldPosition', () => {
    function singlePieceGroup(id: number, pieceId: number, position: { x: number; y: number }): PieceGroup {
        return {
            id,
            pieces: new Map([[pieceId, { x: 0, y: 0 }]]),
            position,
            rotation: 0,
        };
    }

    it('computes world position from group position + offset + point', () => {
        const g: PieceGroup = {
            id: 1,
            pieces: new Map([[5, { x: 10, y: 20 }]]),
            position: { x: 100, y: 200 },
            rotation: 0,
        };

        expect(getWorldPosition({ x: 30, y: 40 }, 5, g)).toEqual({ x: 140, y: 260 });
    });

    it('handles zero offset (single-piece group)', () => {
        const g = singlePieceGroup(1, 5, { x: 50, y: 75 });
        expect(getWorldPosition({ x: 10, y: 20 }, 5, g)).toEqual({ x: 60, y: 95 });
    });

    it('throws if piece is not in the group', () => {
        const g = singlePieceGroup(1, 5, { x: 0, y: 0 });
        expect(() => getWorldPosition({ x: 0, y: 0 }, 99, g)).toThrow();
    });

    it('applies rotation to the local point before translating', () => {
        const g: PieceGroup = {
            id: 1,
            pieces: new Map([[5, { x: 0, y: 0 }]]),
            position: { x: 100, y: 200 },
            rotation: 90,
        };

        expect(getWorldPosition({ x: 10, y: 0 }, 5, g)).toEqual({ x: 100, y: 210 });
    });

    it('applies rotation with a non-zero piece offset', () => {
        const g: PieceGroup = {
            id: 1,
            pieces: new Map([[5, { x: 10, y: 0 }]]),
            position: { x: 50, y: 50 },
            rotation: 180,
        };

        expect(getWorldPosition({ x: 0, y: 0 }, 5, g)).toEqual({ x: 40, y: 50 });
    });
});

describe('normalizeDegrees', () => {
    it('returns values in [0, 360) for any input', () => {
        expect(normalizeDegrees(0)).toBe(0);
        expect(normalizeDegrees(90)).toBe(90);
        expect(normalizeDegrees(360)).toBe(0);
        expect(normalizeDegrees(720)).toBe(0);
        expect(normalizeDegrees(-90)).toBe(270);
        expect(normalizeDegrees(-450)).toBe(270);
    });

    it('preserves fractional values', () => {
        expect(normalizeDegrees(47.3)).toBeCloseTo(47.3);
        expect(normalizeDegrees(360.5)).toBeCloseTo(0.5);
        expect(normalizeDegrees(-0.5)).toBeCloseTo(359.5);
    });
});

describe('signedAngularDelta', () => {
    it('returns 0 for equal angles', () => {
        expect(signedAngularDelta(0, 0)).toBe(0);
        expect(signedAngularDelta(90, 90)).toBe(0);
    });

    it('returns the smallest signed delta in (-180, 180]', () => {
        expect(signedAngularDelta(10, 0)).toBe(10);
        expect(signedAngularDelta(0, 10)).toBe(-10);
        expect(signedAngularDelta(170, 10)).toBe(160);
        expect(signedAngularDelta(10, 170)).toBe(-160);
    });

    it('wraps correctly across the 0/360 boundary', () => {
        expect(signedAngularDelta(359, 1)).toBe(-2);
        expect(signedAngularDelta(1, 359)).toBe(2);
        expect(signedAngularDelta(355, 5)).toBe(-10);
        expect(signedAngularDelta(5, 355)).toBe(10);
    });

    it('returns +180 (not -180) for an exactly opposite pair', () => {
        expect(signedAngularDelta(180, 0)).toBe(180);
    });

    it('handles unnormalized inputs', () => {
        expect(signedAngularDelta(720, 0)).toBe(0);
        expect(signedAngularDelta(-90, 0)).toBe(-90);
    });

    it('yields an upright-equivalent target within 180° for any start angle', () => {
        for (let start = 0; start < 360; start += 7.5) {
            const turn = signedAngularDelta(0, start);
            const target = start + turn;
            expect(Math.abs(turn)).toBeLessThanOrEqual(180);
            expect(target - Math.round(target / 360) * 360).toBeCloseTo(0);
        }
    });
});

describe('state.groups growth', () => {
    function writesOutsideHelpers(state: GameState, added: PieceGroup): void {
        // @ts-expect-error
        state.groups.push(added);
        // @ts-expect-error
        state.groups.splice(0, 1);
        // @ts-expect-error
        state.groups[0] = added;
        // @ts-expect-error
        state.groups.length = 0;
        // @ts-expect-error
        state.groups = [added];
        // @ts-expect-error
        state.groupsById = new Map();
        // @ts-expect-error
        state.pieceToGroup = new Map();
    }

    it('refuses, at compile time, every write to the groups and every reassignment of their indexes outside helpers.ts, so groupsById and pieceToGroup cannot fall out of step', () => {
        expectTypeOf(writesOutsideHelpers).toBeFunction();
    });

    it('keeps the indexes in step when replaceGroups swaps in a new set of groups', () => {
        const replaced: PieceGroup = { id: 3, pieces: new Map([[1, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 };
        const state = makeGameState({ groups: [replaced] });
        const replacement: PieceGroup = { id: 9, pieces: new Map([[4, { x: 0, y: 0 }], [5, { x: 1, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 };

        replaceGroups(state, [replacement]);

        expect(state.groups).toEqual([replacement]);
        expect(state.groupsById).toEqual(new Map([[9, replacement]]));
        expect(state.pieceToGroup).toEqual(new Map([[4, replacement], [5, replacement]]));
    });

    it('copies the groups replaceGroups is given, so the caller keeps no writable alias to them', () => {
        const state = makeGameState();
        const kept: PieceGroup = { id: 1, pieces: new Map([[1, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 };
        const given = [kept];

        replaceGroups(state, given);
        given.push({ id: 2, pieces: new Map([[2, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 });

        expect(state.groups).toEqual([kept]);
    });

    it('keeps the indexes in step when addGroup grows the groups', () => {
        const state = makeGameState({ groups: [] });
        const added: PieceGroup = { id: 7, pieces: new Map([[3, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 };

        addGroup(state, added);

        expect(state.groups).toEqual([added]);
        expect(state.groupsById.get(7)).toBe(added);
        expect(state.pieceToGroup.get(3)).toBe(added);
    });
});
