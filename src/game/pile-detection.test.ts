import { describe, it, expect } from 'vitest';
import type { Edge, Piece, PieceGroup, Point } from '../model/types.js';
import {
    rectsOverlap,
    padRect,
    shouldSuppressMerge,
    PILE_OVERLAP_THRESHOLD,
} from './pile-detection.js';
import { makePiece, makeGameState } from '../test-helpers/fixtures.js';

function makeEdge(
    id: number,
    start: Point,
    end: Point,
    matePieceId: number = -1,
    mateEdgeId: number = -1,
): Edge {
    return { id, mateEdgeId, matePieceId, path: '', start, end };
}

function makeGroup(id: number, pieceId: number, position: Point): PieceGroup {
    return {
        id,
        pieces: new Map([[pieceId, { x: 0, y: 0 }]]),
        position,
        rotation: 0,
    };
}

function makeSquarePiece(
    id: number,
    mates?: {
        right?: { pieceId: number; edgeId: number };
        bottom?: { pieceId: number; edgeId: number };
        left?: { pieceId: number; edgeId: number };
        top?: { pieceId: number; edgeId: number };
    },
): Piece {
    const edgeBase = id * 4;
    const m = mates ?? {};

    return makePiece({ id, edges: [
        makeEdge(
            edgeBase,
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            m.top?.pieceId ?? -1,
            m.top?.edgeId ?? -1,
        ),
        makeEdge(
            edgeBase + 1,
            { x: 100, y: 0 },
            { x: 100, y: 100 },
            m.right?.pieceId ?? -1,
            m.right?.edgeId ?? -1,
        ),
        makeEdge(
            edgeBase + 2,
            { x: 100, y: 100 },
            { x: 0, y: 100 },
            m.bottom?.pieceId ?? -1,
            m.bottom?.edgeId ?? -1,
        ),
        makeEdge(
            edgeBase + 3,
            { x: 0, y: 100 },
            { x: 0, y: 0 },
            m.left?.pieceId ?? -1,
            m.left?.edgeId ?? -1,
        ),
    ] });
}

describe('rectsOverlap', () => {
    it('detects overlap when rects share a region', () => {
        const a = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
        const b = { minX: 50, minY: 50, maxX: 150, maxY: 150 };

        expect(rectsOverlap(a, b)).toBe(true);
    });

    it('detects overlap when one rect is inside another', () => {
        const a = { minX: 0, minY: 0, maxX: 200, maxY: 200 };
        const b = { minX: 50, minY: 50, maxX: 150, maxY: 150 };

        expect(rectsOverlap(a, b)).toBe(true);
        expect(rectsOverlap(b, a)).toBe(true);
    });

    it('detects overlap at shared edge', () => {
        const a = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
        const b = { minX: 100, minY: 0, maxX: 200, maxY: 100 };

        expect(rectsOverlap(a, b)).toBe(true);
    });

    it('returns false when rects are separated horizontally', () => {
        const a = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
        const b = { minX: 200, minY: 0, maxX: 300, maxY: 100 };

        expect(rectsOverlap(a, b)).toBe(false);
    });

    it('returns false when rects are separated vertically', () => {
        const a = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
        const b = { minX: 0, minY: 200, maxX: 100, maxY: 300 };

        expect(rectsOverlap(a, b)).toBe(false);
    });

    it('returns false when rects are diagonally separated', () => {
        const a = { minX: 0, minY: 0, maxX: 50, maxY: 50 };
        const b = { minX: 100, minY: 100, maxX: 150, maxY: 150 };

        expect(rectsOverlap(a, b)).toBe(false);
    });
});

describe('padRect', () => {
    it('expands a rect in all directions', () => {
        const rect = { minX: 50, minY: 50, maxX: 150, maxY: 150 };
        const padded = padRect(rect, 10);

        expect(padded).toEqual({
            minX: 40,
            minY: 40,
            maxX: 160,
            maxY: 160,
        });
    });

    it('handles zero padding', () => {
        const rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
        const padded = padRect(rect, 0);

        expect(padded).toEqual(rect);
    });

    it('can use negative padding to shrink', () => {
        const rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
        const padded = padRect(rect, -10);

        expect(padded).toEqual({
            minX: 10,
            minY: 10,
            maxX: 90,
            maxY: 90,
        });
    });
});

describe('shouldSuppressMerge', () => {
    it('returns false when only a few groups are nearby', () => {
        const piece0 = makeSquarePiece(0, {
            right: { pieceId: 1, edgeId: 5 },
        });
        const piece1 = makeSquarePiece(1, {
            left: { pieceId: 0, edgeId: 1 },
        });
        const piece2 = makeSquarePiece(2);

        const group0 = makeGroup(0, 0, { x: 50, y: 50 });
        const group1 = makeGroup(1, 1, { x: 150, y: 50 });
        const group2 = makeGroup(2, 2, { x: 50, y: 50 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2], groups: [group0, group1, group2] });

        expect(shouldSuppressMerge(0, state)).toBe(false);
    });

    it('returns true when many non-matching groups overlap (a pile)', () => {
        const mates = { right: { pieceId: 1, edgeId: 5 } };
        const piece0 = makeSquarePiece(0, mates);
        const piece1 = makeSquarePiece(1, {
            left: { pieceId: 0, edgeId: 1 },
        });

        const piece2 = makeSquarePiece(2);
        const piece3 = makeSquarePiece(3);
        const piece4 = makeSquarePiece(4);

        const group0 = makeGroup(0, 0, { x: 50, y: 50 });
        const group1 = makeGroup(1, 1, { x: 150, y: 50 });

        const group2 = makeGroup(2, 2, { x: 55, y: 55 });
        const group3 = makeGroup(3, 3, { x: 60, y: 60 });
        const group4 = makeGroup(4, 4, { x: 45, y: 45 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2, piece3, piece4], groups: [group0, group1, group2, group3, group4] });

        expect(shouldSuppressMerge(0, state)).toBe(true);
    });

    it('returns false when group is not found', () => {
        const state = makeGameState({ pieces: [], groups: [] });
        expect(shouldSuppressMerge(999, state)).toBe(false);
    });

    it('returns false when moved group has multiple pieces (assembled chunk)', () => {
        const piece0 = makeSquarePiece(0);
        const piece1 = makeSquarePiece(1);
        const piece2 = makeSquarePiece(2);
        const piece3 = makeSquarePiece(3);
        const piece4 = makeSquarePiece(4);

        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([
                [0, { x: 0, y: 0 }],
                [1, { x: 100, y: 0 }],
            ]),
            position: { x: 50, y: 50 },
            rotation: 0,
        };

        const group2 = makeGroup(2, 2, { x: 55, y: 55 });
        const group3 = makeGroup(3, 3, { x: 60, y: 60 });
        const group4 = makeGroup(4, 4, { x: 45, y: 45 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2, piece3, piece4], groups: [movedGroup, group2, group3, group4] });

        expect(shouldSuppressMerge(0, state)).toBe(false);
    });

    it('allows merge into a gap in an assembled section (mates outnumber non-mates)', () => {
        const piece0 = makeSquarePiece(0, {
            right: { pieceId: 1, edgeId: 5 },
            bottom: { pieceId: 2, edgeId: 10 },
            left: { pieceId: 3, edgeId: 15 },
            top: { pieceId: 4, edgeId: 16 },
        });
        const piece1 = makeSquarePiece(1, {
            left: { pieceId: 0, edgeId: 1 },
        });
        const piece2 = makeSquarePiece(2, {
            top: { pieceId: 0, edgeId: 2 },
        });
        const piece3 = makeSquarePiece(3, {
            right: { pieceId: 0, edgeId: 3 },
        });
        const piece4 = makeSquarePiece(4, {
            bottom: { pieceId: 0, edgeId: 0 },
        });

        const piece5 = makeSquarePiece(5);
        const piece6 = makeSquarePiece(6);
        const piece7 = makeSquarePiece(7);

        const group0 = makeGroup(0, 0, { x: 100, y: 100 });
        const group1 = makeGroup(1, 1, { x: 200, y: 100 });
        const group2 = makeGroup(2, 2, { x: 100, y: 200 });
        const group3 = makeGroup(3, 3, { x: 0, y: 100 });
        const group4 = makeGroup(4, 4, { x: 100, y: 0 });
        const group5 = makeGroup(5, 5, { x: 105, y: 105 });
        const group6 = makeGroup(6, 6, { x: 110, y: 110 });
        const group7 = makeGroup(7, 7, { x: 115, y: 115 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2, piece3, piece4, piece5, piece6, piece7], groups: [group0, group1, group2, group3, group4, group5, group6, group7] });

        expect(shouldSuppressMerge(0, state)).toBe(false);
    });

    it('does not suppress when non-mate groups are not overlapping', () => {
        const piece0 = makeSquarePiece(0, {
            right: { pieceId: 1, edgeId: 5 },
        });
        const piece1 = makeSquarePiece(1, {
            left: { pieceId: 0, edgeId: 1 },
        });
        const piece2 = makeSquarePiece(2);
        const piece3 = makeSquarePiece(3);
        const piece4 = makeSquarePiece(4);

        const group0 = makeGroup(0, 0, { x: 50, y: 50 });
        const group1 = makeGroup(1, 1, { x: 150, y: 50 });

        const group2 = makeGroup(2, 2, { x: 500, y: 500 });
        const group3 = makeGroup(3, 3, { x: 600, y: 600 });
        const group4 = makeGroup(4, 4, { x: 700, y: 700 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2, piece3, piece4], groups: [group0, group1, group2, group3, group4] });

        expect(shouldSuppressMerge(0, state)).toBe(false);
    });

    it('suppresses when exactly at threshold', () => {
        const piece0 = makeSquarePiece(0);
        const pieces = [piece0];
        const groups: PieceGroup[] = [makeGroup(0, 0, { x: 50, y: 50 })];

        for (let i = 1; i <= PILE_OVERLAP_THRESHOLD; i++) {
            pieces.push(makeSquarePiece(i));
            groups.push(makeGroup(i, i, { x: 50 + i * 5, y: 50 + i * 5 }));
        }

        const state = makeGameState({ pieces: pieces, groups: groups });

        expect(shouldSuppressMerge(0, state)).toBe(true);
    });

    it('does not falsely suppress when the moved group is rotated (issue #237)', () => {
        const piece0 = makeSquarePiece(0, {
            left: { pieceId: 1, edgeId: 5 },
        });
        const piece1 = makeSquarePiece(1, {
            right: { pieceId: 0, edgeId: 3 },
        });
        const piece2 = makeSquarePiece(2);
        const piece3 = makeSquarePiece(3);
        const piece4 = makeSquarePiece(4);

        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 100, y: 0 },
            rotation: 90,
        };

        const mateGroup = makeGroup(1, 1, { x: -100, y: 0 });

        const nonMate1 = makeGroup(2, 2, { x: 150, y: 0 });
        const nonMate2 = makeGroup(3, 3, { x: 160, y: 0 });
        const nonMate3 = makeGroup(4, 4, { x: 170, y: 0 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2, piece3, piece4], groups: [movedGroup, mateGroup, nonMate1, nonMate2, nonMate3] });

        expect(shouldSuppressMerge(0, state)).toBe(false);
    });

    it('does not suppress when non-mates equal mates', () => {
        const piece0 = makeSquarePiece(0, {
            right: { pieceId: 1, edgeId: 5 },
            bottom: { pieceId: 2, edgeId: 9 },
            left: { pieceId: 3, edgeId: 13 },
        });
        const piece1 = makeSquarePiece(1, {
            left: { pieceId: 0, edgeId: 1 },
        });
        const piece2 = makeSquarePiece(2, {
            top: { pieceId: 0, edgeId: 2 },
        });
        const piece3 = makeSquarePiece(3, {
            right: { pieceId: 0, edgeId: 3 },
        });

        const piece4 = makeSquarePiece(4);
        const piece5 = makeSquarePiece(5);
        const piece6 = makeSquarePiece(6);

        const group0 = makeGroup(0, 0, { x: 100, y: 100 });
        const group1 = makeGroup(1, 1, { x: 200, y: 100 });
        const group2 = makeGroup(2, 2, { x: 100, y: 200 });
        const group3 = makeGroup(3, 3, { x: 0, y: 100 });
        const group4 = makeGroup(4, 4, { x: 105, y: 105 });
        const group5 = makeGroup(5, 5, { x: 110, y: 110 });
        const group6 = makeGroup(6, 6, { x: 115, y: 115 });

        const state = makeGameState({ pieces: [piece0, piece1, piece2, piece3, piece4, piece5, piece6], groups: [group0, group1, group2, group3, group4, group5, group6] });

        expect(shouldSuppressMerge(0, state)).toBe(false);
    });
});
