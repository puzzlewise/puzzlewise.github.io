import { describe, it, expect } from 'vitest';
import type { GameState, PieceGroup } from '../model/types.js';
import { localToWorld } from '../model/helpers.js';
import { makeGameState, makeMatedPiecePair, makeRectPiece } from '../test-helpers/fixtures.js';
import {
    TEST_MERGE_TOLERANCE_PX,
    TEST_MERGE_ROTATION_TOLERANCE_DEG,
} from '../test-helpers/merge-tolerances.js';
import { processDrop } from './group-merging.js';
import { absorbGroup } from './absorb-group.js';

function pairState(rotation: number, nudge = { x: 0, y: 0 }): GameState {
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

describe('absorbGroup', () => {
    it('places the absorbed piece by its mate edge and removes its group', () => {
        const state = pairState(0);
        expect(absorbGroup(state, 11, 10)).toBe(true);
        expect(state.groups.map((g) => g.id)).toEqual([10]);
        expect(state.groupsById.get(10)?.pieces.get(1)).toEqual({ x: 100, y: 0 });
        expect(state.pieceToGroup.get(1)?.id).toBe(10);
    });

    it('keeps the layout of a multi-piece group it absorbs', () => {
        const { piece0, piece1 } = makeMatedPiecePair();
        const state = makeGameState({
            pieces: [piece0, piece1, makeRectPiece({ id: 2 })],
            groups: [
                { id: 10, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 40, y: 60 }, rotation: 0 },
                {
                    id: 11,
                    pieces: new Map([[1, { x: 30, y: 20 }], [2, { x: 130, y: 20 }]]),
                    position: { x: 500, y: 300 },
                    rotation: 0,
                },
            ],
        });
        expect(absorbGroup(state, 11, 10)).toBe(true);
        expect(state.groupsById.get(10)?.pieces.get(1)).toEqual({ x: 100, y: 0 });
        expect(state.groupsById.get(10)?.pieces.get(2)).toEqual({ x: 200, y: 0 });
        expect(state.pieceToGroup.get(2)?.id).toBe(10);
    });

    it('leaves the surviving group where it was', () => {
        const state = pairState(90, { x: 500, y: -300 });
        absorbGroup(state, 11, 10);
        const into = state.groupsById.get(10);
        expect(into?.position).toEqual({ x: 40, y: 60 });
        expect(into?.rotation).toBe(90);
    });

    it.each([0, 90, 37])('matches the layout a real drop produces at %i degrees', (rotation) => {
        const dropped = pairState(rotation, { x: 3, y: 2 });
        const result = processDrop(11, dropped, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
        expect(result?.merges).toEqual([{ from: 11, into: 10 }]);

        const absorbed = pairState(rotation, { x: 3, y: 2 });
        absorbGroup(absorbed, 11, 10);

        const a = dropped.groupsById.get(10)?.pieces.get(1);
        const b = absorbed.groupsById.get(10)?.pieces.get(1);
        expect(b?.x).toBeCloseTo(a?.x ?? NaN, 6);
        expect(b?.y).toBeCloseTo(a?.y ?? NaN, 6);
    });

    it.each([
        ['a missing absorbed group', 99, 10],
        ['a missing surviving group', 11, 99],
        ['a group absorbed into itself', 10, 10],
    ])('refuses %s without changing the table', (_label, fromId, intoId) => {
        const state = pairState(0);
        expect(absorbGroup(state, fromId, intoId)).toBe(false);
        expect(state.groups.map((g) => g.id)).toEqual([10, 11]);
    });

    it('refuses groups with no mate between them', () => {
        const state = pairState(0);
        for (const piece of state.pieces) {
            for (const edge of piece.edges) { edge.matePieceId = -1; edge.mateEdgeId = -1; }
        }
        expect(absorbGroup(state, 11, 10)).toBe(false);
        expect(state.groups).toHaveLength(2);
    });
});
