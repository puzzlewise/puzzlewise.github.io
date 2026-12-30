import { describe, it, expect } from 'vitest';
import type { Edge, Piece, PieceGroup, Point } from '../model/types.js';
import {
    mergeGroups,
    selectBestCandidate,
    processDrop,
} from './group-merging.js';
import type { MergeCandidate } from './merge-detection.js';
import { getWorldPosition, rotatePoint } from '../model/helpers.js';
import {
    makeGameState,
    makeCenteredGroup,
    makeLegacyClassicMateScenarios,
    makeMatedRow,
    makePiece,
    makeRectPiece,
    makeWideRowScenario,
} from '../test-helpers/fixtures.js';
import {
    TEST_MERGE_TOLERANCE_PX,
    TEST_MERGE_ROTATION_TOLERANCE_DEG,
} from '../test-helpers/merge-tolerances.js';
import { measureEdgeAlignment } from './merge-detection.js';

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

function createThreePieceRow(): {
    pieces: Piece[];
    edges: {
        p0Right: Edge;
        p1Left: Edge;
        p1Right: Edge;
        p2Left: Edge;
    };
} {
    const p0Right = makeEdge(0, { x: 100, y: 0 }, { x: 100, y: 100 }, 1, 1);
    const p1Left = makeEdge(1, { x: 0, y: 100 }, { x: 0, y: 0 }, 0, 0);

    const p1Right = makeEdge(2, { x: 100, y: 0 }, { x: 100, y: 100 }, 2, 3);
    const p2Left = makeEdge(3, { x: 0, y: 100 }, { x: 0, y: 0 }, 1, 2);

    const piece0 = makePiece({ id: 0, edges: [
        makeEdge(20, { x: 0, y: 0 }, { x: 100, y: 0 }),
        p0Right,
        makeEdge(21, { x: 100, y: 100 }, { x: 0, y: 100 }),
        makeEdge(22, { x: 0, y: 100 }, { x: 0, y: 0 }),
    ] });

    const piece1 = makePiece({ id: 1, edges: [
        makeEdge(23, { x: 0, y: 0 }, { x: 100, y: 0 }),
        p1Right,
        makeEdge(24, { x: 100, y: 100 }, { x: 0, y: 100 }),
        p1Left,
    ] });

    const piece2 = makePiece({ id: 2, edges: [
        makeEdge(25, { x: 0, y: 0 }, { x: 100, y: 0 }),
        makeEdge(26, { x: 100, y: 0 }, { x: 100, y: 100 }),
        makeEdge(27, { x: 100, y: 100 }, { x: 0, y: 100 }),
        p2Left,
    ] });

    return {
        pieces: [piece0, piece1, piece2],
        edges: { p0Right, p1Left, p1Right, p2Left },
    };
}

describe('mergeGroups', () => {
    it('transfers pieces from moved group to target group', () => {
        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 100, y: 0 },
            rotation: 0,
        };
        const targetGroup: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 200, y: 0 },
            rotation: 0,
        };

        const state = makeGameState({ groups: [movedGroup, targetGroup] });
        const result = mergeGroups(state, { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

        expect(result.pieces.has(0)).toBe(true);
        expect(result.pieces.has(1)).toBe(true);
        expect(result.pieces.size).toBe(2);
    });

    it('preserves world positions after merge (no snap)', () => {
        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 100, y: 50 },
            rotation: 0,
        };
        const targetGroup: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 300, y: 50 },
            rotation: 0,
        };

        mergeGroups(makeGameState({ groups: [movedGroup, targetGroup] }), { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

        const offset0 = targetGroup.pieces.get(0)!;
        expect(offset0.x).toBeCloseTo(-200);
        expect(offset0.y).toBeCloseTo(0);
    });

    it('applies snap delta before merging', () => {
        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 105, y: 0 },
            rotation: 0,
        };
        const targetGroup: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 200, y: 0 },
            rotation: 0,
        };

        mergeGroups(makeGameState({ groups: [movedGroup, targetGroup] }), { movedGroup, targetGroup, snapDelta: { x: -5, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

        const offset0 = targetGroup.pieces.get(0)!;
        expect(offset0.x).toBeCloseTo(-100);
        expect(offset0.y).toBeCloseTo(0);
    });

    it('handles multi-piece moved group', () => {
        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([
                [0, { x: 0, y: 0 }],
                [1, { x: 100, y: 0 }],
            ]),
            position: { x: 50, y: 50 },
            rotation: 0,
        };
        const targetGroup: PieceGroup = {
            id: 2,
            pieces: new Map([[2, { x: 0, y: 0 }]]),
            position: { x: 250, y: 50 },
            rotation: 0,
        };

        mergeGroups(makeGameState({ groups: [movedGroup, targetGroup] }), { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

        expect(targetGroup.pieces.size).toBe(3);

        expect(targetGroup.pieces.get(0)!.x).toBeCloseTo(-200);
        expect(targetGroup.pieces.get(0)!.y).toBeCloseTo(0);

        expect(targetGroup.pieces.get(1)!.x).toBeCloseTo(-100);
        expect(targetGroup.pieces.get(1)!.y).toBeCloseTo(0);

        expect(targetGroup.pieces.get(2)!.x).toBeCloseTo(0);
        expect(targetGroup.pieces.get(2)!.y).toBeCloseTo(0);
    });

    it('returns the target group', () => {
        const movedGroup = makeGroup(0, 0, { x: 0, y: 0 });
        const targetGroup = makeGroup(1, 1, { x: 100, y: 0 });

        const state = makeGameState({ groups: [movedGroup, targetGroup] });
        const result = mergeGroups(state, { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

        expect(result).toBe(targetGroup);
    });

    it('handles snap with both x and y correction', () => {
        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 108, y: -5 },
            rotation: 0,
        };
        const targetGroup: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 200, y: 0 },
            rotation: 0,
        };

        mergeGroups(makeGameState({ groups: [movedGroup, targetGroup] }), { movedGroup, targetGroup, snapDelta: { x: -8, y: 5 }, movedPiece: makeRectPiece({ id: 0 }) });

        const offset0 = targetGroup.pieces.get(0)!;
        expect(offset0.x).toBeCloseTo(-100);
        expect(offset0.y).toBeCloseTo(0);
    });

    it.each([0, 1, 2, 3] as const)(
        'preserves each piece’s world position at rotation=%i',
        (rotation) => {
            const movedGroup: PieceGroup = {
                id: 0,
                pieces: new Map([
                    [0, { x: 0, y: 0 }],
                    [1, { x: 100, y: 0 }],
                ]),
                position: { x: 50, y: 20 },
                rotation,
            };
            const targetGroup: PieceGroup = {
                id: 2,
                pieces: new Map([[2, { x: 0, y: 0 }]]),
                position: { x: 300, y: 80 },
                rotation,
            };

            const worldBefore = new Map<number, { x: number; y: number }>();
            for (const id of [0, 1]) {
                worldBefore.set(id, getWorldPosition({ x: 0, y: 0 }, id, movedGroup));
            }
            worldBefore.set(2, getWorldPosition({ x: 0, y: 0 }, 2, targetGroup));

            mergeGroups(makeGameState({ groups: [movedGroup, targetGroup] }), { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

            for (const [id, expected] of worldBefore) {
                const after = getWorldPosition({ x: 0, y: 0 }, id, targetGroup);
                expect(after.x).toBeCloseTo(expected.x);
                expect(after.y).toBeCloseTo(expected.y);
            }
        },
    );
});

describe('selectBestCandidate', () => {
    function makeCandidate(snapDelta: Point): MergeCandidate {
        return {
            movedGroup: makeGroup(0, 0, { x: 0, y: 0 }),
            targetGroup: makeGroup(1, 1, { x: 0, y: 0 }),
            movedPiece: makePiece({ id: 0, edges: [] }),
            movedEdge: makeEdge(0, { x: 0, y: 0 }, { x: 0, y: 0 }),
            targetPiece: makePiece({ id: 1, edges: [] }),
            targetEdge: makeEdge(1, { x: 0, y: 0 }, { x: 0, y: 0 }),
            snapDelta,
        };
    }

    it('picks the candidate with smallest snap delta', () => {
        const candidates = [
            makeCandidate({ x: 10, y: 5 }),
            makeCandidate({ x: 1, y: 2 }),
            makeCandidate({ x: -8, y: 3 }),
        ];

        const best = selectBestCandidate(candidates);
        expect(best.snapDelta).toEqual({ x: 1, y: 2 });
    });

    it('returns the only candidate when there is one', () => {
        const candidates = [makeCandidate({ x: 5, y: 5 })];
        const best = selectBestCandidate(candidates);
        expect(best.snapDelta).toEqual({ x: 5, y: 5 });
    });

    it('handles negative deltas correctly', () => {
        const candidates = [
            makeCandidate({ x: -2, y: -3 }),
            makeCandidate({ x: 4, y: 4 }),
        ];

        const best = selectBestCandidate(candidates);
        expect(best.snapDelta).toEqual({ x: -2, y: -3 });
    });

    it('throws when given empty candidates', () => {
        expect(() => selectBestCandidate([])).toThrow('No candidates');
    });

    it('picks the first when deltas are equal', () => {
        const c1 = makeCandidate({ x: 3, y: 0 });
        const c2 = makeCandidate({ x: 0, y: 3 });

        const best = selectBestCandidate([c1, c2]);
        expect(best).toBe(c1);
    });
});

describe('processDrop', () => {
    it('merges two perfectly aligned adjacent pieces', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });

        const result = processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result).not.toBeNull();
        expect(result!.merges).toHaveLength(1);
        expect(state.groups).toHaveLength(1);
        expect(state.groups[0].pieces.size).toBe(2);
    });

    it('reports the merge as absorbed group into surviving group', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });

        const result = processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result?.merges).toEqual([{ from: 0, into: 1 }]);
    });

    it('removes the moved group after merge', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });

        processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(state.groups.find((g) => g.id === 0)).toBeUndefined();
        expect(state.groups.find((g) => g.id === 1)).toBeDefined();
    });

    it('returns null when no merges are possible', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 500, y: 500 });
        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });

        const result = processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
        expect(result).toBeNull();
        expect(state.groups).toHaveLength(2);
    });

    it('returns null for invalid group id', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();
        const state = makeGameState({ pieces: [piece0, piece1], groups: [makeGroup(0, 0, { x: 0, y: 0 }), makeGroup(1, 1, { x: 100, y: 0 })] });

        const result = processDrop(999, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
        expect(result).toBeNull();
    });

    it('snaps pieces into perfect alignment on merge', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 105, y: 3 });
        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });

        processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        const survivingGroup = state.groups[0];
        const offset0 = survivingGroup.pieces.get(0)!;
        const offset1 = survivingGroup.pieces.get(1)!;

        expect(offset0.x - offset1.x).toBeCloseTo(-100);
        expect(offset0.y - offset1.y).toBeCloseTo(0);
    });

    it('handles cascading merges (three pieces in a row)', () => {
        const { pieces } = createThreePieceRow();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const group2 = makeGroup(2, 2, { x: 200, y: 0 });
        const state = makeGameState({ pieces, groups: [group0, group1, group2] });

        const result = processDrop(1, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result).not.toBeNull();
        expect(result!.merges).toHaveLength(2);
        expect(state.groups).toHaveLength(1);
        expect(state.groups[0].pieces.size).toBe(3);
    });

    it('reports a cascade in order, the first survivor becoming the next absorbed group', () => {
        const { pieces } = createThreePieceRow();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const group2 = makeGroup(2, 2, { x: 200, y: 0 });
        const state = makeGameState({ pieces, groups: [group0, group1, group2] });

        const result = processDrop(1, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result?.merges).toHaveLength(2);
        expect(result?.merges[1].from).toBe(result?.merges[0].into);
        expect(result?.merges.at(-1)?.into).toBe(result?.group.id);
    });

    it('preserves piece world positions through cascading merges', () => {
        const { pieces } = createThreePieceRow();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const group2 = makeGroup(2, 2, { x: 200, y: 0 });
        const state = makeGameState({ pieces, groups: [group0, group1, group2] });

        processDrop(1, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        const final = state.groups[0];

        for (const [pieceId, offset] of final.pieces) {
            const worldX = final.position.x + offset.x;
            const worldY = final.position.y + offset.y;

            expect(worldX).toBeCloseTo(pieceId * 100);
            expect(worldY).toBeCloseTo(0);
        }
    });

    it('does not merge pieces that are already in the same group', () => {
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

        const result = processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
        expect(result).toBeNull();
        expect(state.groups).toHaveLength(1);
    });

    it('correctly handles merge when moved group has multiple pieces', () => {
        const { pieces } = createThreePieceRow();

        const groupA: PieceGroup = {
            id: 0,
            pieces: new Map([
                [0, { x: 0, y: 0 }],
                [1, { x: 100, y: 0 }],
            ]),
            position: { x: 0, y: 0 },
            rotation: 0,
        };
        const groupB = makeGroup(2, 2, { x: 200, y: 0 });

        const state = makeGameState({ pieces, groups: [groupA, groupB] });

        const result = processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result).not.toBeNull();
        expect(result!.merges).toHaveLength(1);
        expect(state.groups).toHaveLength(1);
        expect(state.groups[0].pieces.size).toBe(3);
    });

    it('returns the surviving group after merge', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const group0 = makeGroup(0, 0, { x: 0, y: 0 });
        const group1 = makeGroup(1, 1, { x: 100, y: 0 });
        const state = makeGameState({ pieces: [piece0, piece1], groups: [group0, group1] });

        const result = processDrop(0, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result).not.toBeNull();
        expect(result!.group.pieces.size).toBe(2);
        expect(state.groups).toContain(result!.group);
    });
});

describe('mergeGroups with rotation snap', () => {
    it('snaps the moved group rotation to the target rotation before merging', () => {
        const { piece0, piece1 } = createAdjacentPiecePair();

        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 148.285, y: 98.225 },
            rotation: 92,
        };
        const targetGroup: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 300, y: 100 },
            rotation: 90,
        };
        const state = makeGameState({ pieces: [piece0, piece1], groups: [movedGroup, targetGroup] });

        const pivotLocal = { x: 50, y: 50 };
        const rotOld = rotatePoint(pivotLocal, 92);
        const rotNew = rotatePoint(pivotLocal, 90);
        const expectedPositionAfterSnap = {
            x: movedGroup.position.x + rotOld.x - rotNew.x,
            y: movedGroup.position.y + rotOld.y - rotNew.y,
        };

        mergeGroups(state, { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: piece0 });

        expect(targetGroup.rotation).toBeCloseTo(90);

        expect(targetGroup.pieces.has(0)).toBe(true);

        const worldAfter = getWorldPosition({ x: 0, y: 0 }, 0, targetGroup);
        expect(worldAfter.x).toBeCloseTo(expectedPositionAfterSnap.x);
        expect(worldAfter.y).toBeCloseTo(expectedPositionAfterSnap.y);
    });

    it('is a no-op for already-aligned rotations', () => {
        const movedGroup: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }]]),
            position: { x: 100, y: 50 },
            rotation: 90,
        };
        const targetGroup: PieceGroup = {
            id: 1,
            pieces: new Map([[1, { x: 0, y: 0 }]]),
            position: { x: 300, y: 50 },
            rotation: 90,
        };

        mergeGroups(makeGameState({ groups: [movedGroup, targetGroup] }), { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: makeRectPiece({ id: 0 }) });

        const worldPiece0 = getWorldPosition({ x: 0, y: 0 }, 0, targetGroup);
        expect(worldPiece0.x).toBeCloseTo(100);
        expect(worldPiece0.y).toBeCloseTo(50);

        expect(targetGroup.rotation).toBeCloseTo(90);
    });
});

describe('piece-anchored merge pivot (issue #530)', () => {
    it('pivots the rotation snap on the moved piece, keeping its center fixed', () => {
        const { state, movedGroup, targetGroup, piece1 } = makeWideRowScenario(8);
        const before = getWorldPosition({ x: 50, y: 50 }, 1, movedGroup);

        mergeGroups(state, { movedGroup, targetGroup, snapDelta: { x: 0, y: 0 }, movedPiece: piece1 });

        const after = getWorldPosition({ x: 50, y: 50 }, 1, targetGroup);
        expect(after.x).toBeCloseTo(before.x);
        expect(after.y).toBeCloseTo(before.y);
    });

    it('processDrop merges a wide group flush at one piece into exact alignment', () => {
        const { state, piece0, piece1 } = makeWideRowScenario(8);

        const result = processDrop(11, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);

        expect(result).not.toBeNull();
        expect(result!.group.pieces.size).toBe(6);
        const movedStart = getWorldPosition(piece1.edges[3].start, 1, result!.group);
        const targetEnd = getWorldPosition(piece0.edges[1].end, 0, result!.group);
        expect(movedStart.x).toBeCloseTo(targetEnd.x);
        expect(movedStart.y).toBeCloseTo(targetEnd.y);
    });
});

describe('merge application agrees with the measured snap on legacy-Classic geometry', () => {
    it('lands every mated edge pair together after a free-rotation snap because measurement and application pivot on the same tab-inclusive piece center', () => {
        const scenarios = makeLegacyClassicMateScenarios(8, { x: 2, y: -1.5 });
        expect(scenarios.length).toBeGreaterThan(30);

        let worstGap = 0;
        for (const s of scenarios) {
            const m = measureEdgeAlignment(
                s.movedPiece, s.movedEdge, s.movedGroup,
                s.targetPiece, s.targetEdge, s.targetGroup,
            );
            mergeGroups(s.state, {
                movedGroup: s.movedGroup,
                targetGroup: s.targetGroup,
                movedPiece: s.movedPiece,
                snapDelta: m.snapDelta,
            });
            const movedStart = getWorldPosition(s.movedEdge.start, s.movedPiece.id, s.targetGroup);
            const movedEnd = getWorldPosition(s.movedEdge.end, s.movedPiece.id, s.targetGroup);
            const targetStart = getWorldPosition(s.targetEdge.start, s.targetPiece.id, s.targetGroup);
            const targetEnd = getWorldPosition(s.targetEdge.end, s.targetPiece.id, s.targetGroup);
            worstGap = Math.max(
                worstGap,
                Math.hypot(movedStart.x - targetEnd.x, movedStart.y - targetEnd.y),
                Math.hypot(movedEnd.x - targetStart.x, movedEnd.y - targetStart.y),
            );
        }
        expect(worstGap).toBeLessThan(1e-6);
    });
});

describe('processDrop with groups that may not be merged with', () => {
    function row() {
        const pieces = makeMatedRow(3);
        const groups = pieces.map(({ id }) => makeCenteredGroup(id, id, { x: 50 + id * 100, y: 50 }));
        return makeGameState({ pieces, groups });
    }
    const drop = (state: ReturnType<typeof row>, id: number, barred: number) =>
        processDrop(id, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG, (other) => other !== barred);

    it('merges with the other mates only', () => {
        const state = row();

        expect(drop(state, 1, 2)!.merges).toEqual([{ from: 1, into: 0 }]);
        expect(state.groups.map(({ id }) => id)).toEqual([0, 2]);
    });

    it('merges nothing when the dropped group itself is barred', () => {
        expect(drop(row(), 1, 1)).toBeNull();
    });
});
