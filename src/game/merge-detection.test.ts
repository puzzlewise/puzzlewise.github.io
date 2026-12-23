import { describe, it, expect } from 'vitest';
import type { Edge, Piece, PieceGroup, Point } from '../model/types.js';
import {
    checkEdgeAlignment,
    detectMerges,
    measureEdgeAlignment,
} from './merge-detection.js';
import { makePiece, makeGameState, makeWideRowScenario } from '../test-helpers/fixtures.js';
import {
    TEST_MERGE_TOLERANCE_PX,
    TEST_MERGE_ROTATION_TOLERANCE_DEG,
} from '../test-helpers/merge-tolerances.js';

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

function createAdjacentPiecePair(): {
    piece0: Piece;
    piece1: Piece;
    rightEdge: Edge;
    leftEdge: Edge;
} {
    const rightEdge = makeEdge(0, { x: 100, y: 0 }, { x: 100, y: 100 }, 1, 1);
    const leftEdge = makeEdge(1, { x: 0, y: 100 }, { x: 0, y: 0 }, 0, 0);

    const piece0 = makePiece({ id: 0, edges: [
        makeEdge(10, { x: 0, y: 0 }, { x: 100, y: 0 }),
        rightEdge,
        makeEdge(11, { x: 100, y: 100 }, { x: 0, y: 100 }),
        makeEdge(12, { x: 0, y: 100 }, { x: 0, y: 0 }),
    ] });

    const piece1 = makePiece({ id: 1, edges: [
        makeEdge(13, { x: 0, y: 0 }, { x: 100, y: 0 }),
        makeEdge(14, { x: 100, y: 0 }, { x: 100, y: 100 }),
        makeEdge(15, { x: 100, y: 100 }, { x: 0, y: 100 }),
        leftEdge,
    ] });

    return { piece0, piece1, rightEdge, leftEdge };
}

describe('checkEdgeAlignment', () => {
    it('detects alignment when edges are perfectly positioned', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(0);
        expect(result.snapDelta.y).toBeCloseTo(0);
    });

    it('detects alignment within tolerance', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const offset = TEST_MERGE_TOLERANCE_PX - 1;
        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100 + offset, y: 0 });

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(offset);
        expect(result.snapDelta.y).toBeCloseTo(0);
    });

    it('rejects alignment beyond tolerance', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const offset = TEST_MERGE_TOLERANCE_PX + 5;
        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100 + offset, y: 0 });

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(false);
    });

    it('handles diagonal misalignment', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 110, y: 10 });

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
    });

    it('computes correct snap delta for vertical misalignment', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 10 });

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(0);
        expect(result.snapDelta.y).toBeCloseTo(10);
    });

    it('rejects when the two groups have different rotations beyond tolerance', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 100, y: 0 },
            rotation: 90,
        };

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(false);
    });

    it('accepts alignment when both groups share the same non-zero rotation', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 90,
        };
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 0, y: 100 },
            rotation: 90,
        };

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(0);
        expect(result.snapDelta.y).toBeCloseTo(0);
    });

    it('uses custom tolerance when provided', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 115, y: 0 });

        const strictResult = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            10,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );
        expect(strictResult.aligned).toBe(false);

        const lenientResult = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            20,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );
        expect(lenientResult.aligned).toBe(true);
    });
});

describe('checkEdgeAlignment with angular tolerance', () => {
    it('rejects pairs whose rotations differ by more than the tolerance', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        };
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 100, y: 0 },
            rotation: 15,
        };

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(false);
        expect(result.snapDelta).toEqual({ x: 0, y: 0 });
    });

    it('accepts pairs whose rotations differ by less than the tolerance', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 5,
        };
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 95.45, y: 4.17 },
            rotation: 0,
        };

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(0, 1);
        expect(result.snapDelta.y).toBeCloseTo(0, 1);
    });

    it('rejects a 15° delta with a 10° tolerance but accepts with rotationTolerance=20', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 15,
        };
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 85.36, y: 11.24 },
            rotation: 0,
        };

        const rejectedResult = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );
        expect(rejectedResult.aligned).toBe(false);

        const acceptedResult = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            20,
        );
        expect(acceptedResult.aligned).toBe(true);
    });

    it('accepts pairs whose rotations match exactly (quarter-turn parity)', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 90,
        };
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 0, y: 100 },
            rotation: 90,
        };

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(0);
        expect(result.snapDelta.y).toBeCloseTo(0);
    });

    it('correctly handles wrap-around (e.g. moved=355°, target=5°)', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();

        const group0: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 355,
        };
        const group1: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 108.34, y: 0 },
            rotation: 5,
        };

        const result = checkEdgeAlignment(
            piece0, rightEdge, group0,
            piece1, leftEdge, group1,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
        expect(result.snapDelta.x).toBeCloseTo(0, 1);
        expect(result.snapDelta.y).toBeCloseTo(0, 1);
    });
});

describe('measureEdgeAlignment', () => {
    it('reports distance, rotation delta, and snap delta for an offset pair', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();
        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 112, y: 0 });

        const m = measureEdgeAlignment(
            piece1, leftEdge, group1,
            piece0, rightEdge, group0,
        );

        expect(m.rotationDelta).toBeCloseTo(0);
        expect(m.distance).toBeCloseTo(12);
        expect(m.snapDelta.x).toBeCloseTo(-12);
        expect(m.snapDelta.y).toBeCloseTo(0);
    });

    it('reports the wrap-aware rotation delta (target − moved)', () => {
        const { piece0, piece1, rightEdge, leftEdge } = createAdjacentPiecePair();
        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        group0.rotation = 10;
        group1.rotation = 350;

        const m = measureEdgeAlignment(
            piece1, leftEdge, group1,
            piece0, rightEdge, group0,
        );

        expect(m.rotationDelta).toBeCloseTo(20);
    });
});

describe('piece-anchored rotation snap pivot (issue #530)', () => {
    it('measures a flush edge on a wide group as flush, regardless of group size', () => {
        const { movedGroup, targetGroup, piece0, piece1 } = makeWideRowScenario(8);

        const m = measureEdgeAlignment(
            piece1, piece1.edges[3], movedGroup,
            piece0, piece0.edges[1], targetGroup,
        );

        expect(m.rotationDelta).toBeCloseTo(-8);
        expect(m.distance).toBeCloseTo(0, 6);
    });

    it('accepts the wide-group flush edge within tolerance', () => {
        const { movedGroup, targetGroup, piece0, piece1 } = makeWideRowScenario(8);

        const result = checkEdgeAlignment(
            piece1, piece1.edges[3], movedGroup,
            piece0, piece0.edges[1], targetGroup,
            TEST_MERGE_TOLERANCE_PX,
            TEST_MERGE_ROTATION_TOLERANCE_DEG,
        );

        expect(result.aligned).toBe(true);
    });
});

describe('detectMerges', () => {
    it('finds a merge when two adjacent pieces are close enough', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 5 });

        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });
        const candidates = detectMerges(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(candidates).toHaveLength(1);
        expect(candidates[0].movedGroup.id).toBe(0);
        expect(candidates[0].targetGroup.id).toBe(1);
    });

    it('returns empty when pieces are too far apart', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 500, y: 500 });

        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });
        const candidates = detectMerges(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(candidates).toHaveLength(0);
    });

    it('returns empty for an invalid group ID', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();
        const state = makeGameState({ pieces: [piece0, piece1], groups: [makeGroup(0, 0, { x: 0, y: 0 }), makeGroup(1, 1, { x: 100, y: 0 })] });

        const candidates = detectMerges(999, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
        expect(candidates).toHaveLength(0);
    });

    it('does not report edges between pieces in the same group', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group: PieceGroup = {
            id: 0,
            pieces: new Map([
                [0, { x: 0, y: 0 }],
                [1, { x: 100, y: 0 }],
            ]),
            position: { x: 0, y: 0 },
            rotation: 0,
        };

        const state = makeGameState({ pieces: [piece0, piece1], groups: [group] });
        const candidates = detectMerges(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(candidates).toHaveLength(0);
    });

    it('finds multiple merge candidates when surrounded', () => {
        const centerRight = makeEdge(0, { x: 100, y: 0 }, { x: 100, y: 100 }, 1, 1);
        const centerBottom = makeEdge(2, { x: 100, y: 100 }, { x: 0, y: 100 }, 2, 3);

        const rightLeft = makeEdge(1, { x: 0, y: 100 }, { x: 0, y: 0 }, 0, 0);
        const bottomTop = makeEdge(3, { x: 0, y: 0 }, { x: 100, y: 0 }, 0, 2);

        const center = makePiece({ id: 0, edges: [
            makeEdge(10, { x: 0, y: 0 }, { x: 100, y: 0 }),
            centerRight,
            centerBottom,
            makeEdge(11, { x: 0, y: 100 }, { x: 0, y: 0 }),
        ] });

        const rightPiece = makePiece({ id: 1, edges: [
            makeEdge(12, { x: 0, y: 0 }, { x: 100, y: 0 }),
            makeEdge(13, { x: 100, y: 0 }, { x: 100, y: 100 }),
            makeEdge(14, { x: 100, y: 100 }, { x: 0, y: 100 }),
            rightLeft,
        ] });

        const bottomPiece = makePiece({ id: 2, edges: [
            bottomTop,
            makeEdge(15, { x: 100, y: 0 }, { x: 100, y: 100 }),
            makeEdge(16, { x: 100, y: 100 }, { x: 0, y: 100 }),
            makeEdge(17, { x: 0, y: 100 }, { x: 0, y: 0 }),
        ] });

        const centerGroup = makeGroup(0, 0, { x: 0, y: 0 });
        const rightGroup = makeGroup(1, 1, { x: 100, y: 0 });
        const bottomGroup = makeGroup(2, 2, { x: 0, y: 100 });

        const state = makeGameState({ pieces: [center, rightPiece, bottomPiece], groups: [centerGroup, rightGroup, bottomGroup] });

        const candidates = detectMerges(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(candidates).toHaveLength(2);

        const targetGroupIds = candidates.map((c) => c.targetGroup.id).sort((a, b) => a - b);
        expect(targetGroupIds).toEqual([1, 2]);
    });

    it('includes correct snap delta in candidates', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 108, y: -5 });

        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });
        const candidates = detectMerges(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(candidates).toHaveLength(1);
        expect(candidates[0].snapDelta.x).toBeCloseTo(8);
        expect(candidates[0].snapDelta.y).toBeCloseTo(-5);
    });
});
