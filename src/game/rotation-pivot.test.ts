import { describe, it, expect } from 'vitest';
import { getBorderEdges, getGroup, getPiece } from '../model/helpers.js';
import {
    makeLegacyClassicMateScenarios,
    makeTwoMatedEndsRow,
    makeWideRowScenario,
} from '../test-helpers/fixtures.js';
import { measureEdgeAlignment } from './merge-detection.js';
import { pickManualRotationPivot } from './rotation-pivot.js';
import { rotateGroup } from './rotate-group.js';

const TOLERANCE_PX = 18;

describe('pickManualRotationPivot', () => {
    it('picks the mated piece center regardless of angular error', () => {
        const { state, movedGroup } = makeWideRowScenario(45);

        const pivot = pickManualRotationPivot(state, movedGroup, TOLERANCE_PX);

        expect(pivot).not.toBeNull();
        expect(pivot!.pieceId).toBe(1);
        expect(pivot!.pivotLocal.x).toBeCloseTo(50);
        expect(pivot!.pivotLocal.y).toBeCloseTo(50);
    });

    it('returns null when no mate is within the snap distance', () => {
        const { state, movedGroup } = makeWideRowScenario(8);
        movedGroup.position = { ...movedGroup.position, x: movedGroup.position.x + TOLERANCE_PX + 7 };

        expect(pickManualRotationPivot(state, movedGroup, TOLERANCE_PX)).toBeNull();
    });

    it.each([1, 5] as const)(
        'picks the closest mated piece when several are in range (piece %i closest)',
        (closest) => {
            const { state } = makeTwoMatedEndsRow(closest);

            const pivot = pickManualRotationPivot(state, getGroup(state, 11), TOLERANCE_PX);

            expect(pivot!.pieceId).toBe(closest);
            expect(pivot!.pivotLocal.x).toBeCloseTo(closest === 1 ? 50 : 450);
            expect(pivot!.pivotLocal.y).toBeCloseTo(50);
        },
    );

    it('passes over a mate that may not be snapped to', () => {
        const { state } = makeTwoMatedEndsRow(1);
        const group = getGroup(state, 11);
        const closestMate = getBorderEdges(group, state).find(({ piece }) => piece.id === 1)!.mateGroup.id;

        expect(pickManualRotationPivot(state, group, TOLERANCE_PX, (id) => id !== closestMate)!.pieceId).toBe(5);
        expect(pickManualRotationPivot(state, group, TOLERANCE_PX, () => false)).toBeNull();
    });

    it('returns null outside free-rotation mode', () => {
        const { state, movedGroup } = makeWideRowScenario(8);
        state.rotationMode = 'quarter-turn';

        expect(pickManualRotationPivot(state, movedGroup, TOLERANCE_PX)).toBeNull();
    });

    it('returns null for a non-finite or non-positive tolerance (corrupted-state hardening)', () => {
        const { state, movedGroup } = makeWideRowScenario(8);

        expect(pickManualRotationPivot(state, movedGroup, NaN)).toBeNull();
        expect(pickManualRotationPivot(state, movedGroup, 0)).toBeNull();
    });

    it('returns null when the picked piece center is poisoned by a non-finite path coordinate', () => {
        const { state, movedGroup } = makeWideRowScenario(0);
        getPiece(state, 1).edges[0].path = 'M 1e999 0 L 0 0';

        expect(pickManualRotationPivot(state, movedGroup, TOLERANCE_PX)).toBeNull();
    });
});

describe('pickManualRotationPivot on legacy-Classic geometry', () => {
    it('rotating about the picked pivot leaves every mate distance unchanged because the pivot is the tab-inclusive piece center that measurement simulates', () => {
        const scenarios = makeLegacyClassicMateScenarios(8, { x: 2, y: -1.5 });
        expect(scenarios.length).toBeGreaterThan(30);

        let worstShift = 0;
        for (const s of scenarios) {
            const distances = () => getBorderEdges(s.movedGroup, s.state).map((c) =>
                measureEdgeAlignment(
                    c.piece, c.edge, s.movedGroup, c.matePiece, c.mateEdge, c.mateGroup,
                ).distance);
            const pivot = pickManualRotationPivot(s.state, s.movedGroup, 18);
            expect(pivot).not.toBeNull();
            const before = distances();

            rotateGroup(s.movedGroup, s.state.piecesById, 5, pivot!.pivotLocal);

            const after = distances();
            before.forEach((d, i) => {
                worstShift = Math.max(worstShift, Math.abs(d - after[i]));
            });
        }
        expect(worstShift).toBeLessThan(1e-6);
    });
});
