import { describe, it, expect } from 'vitest';
import type { GameState, PieceGroup, Point } from '../model/types.js';
import {
    makeCenteredGroup,
    makeGameState,
    makeLegacyClassicMateScenarios,
    makeMatedPiecePair,
    makePiece,
    makeTwoMatedEndsRow,
    makeWideRowScenario,
} from '../test-helpers/fixtures.js';
import { measureEdgeAlignment } from './merge-detection.js';
import { buildProximityContext, selectStickyWinner, type ProximityContext } from './snap-proximity-context.js';
import { computeSnapProximityRotation, ROTATION_COMPLETE_AT_FRACTION as F } from './snap-proximity-rotation.js';
import { getBorderEdges, getGroup, getPiece } from '../model/helpers.js';
import { rotateGroup } from './rotate-group.js';

const D = 40;
const T = 20;
const TOL = { tolerancePx: D, rotationToleranceDeg: T };

function makeGroupOf(id: number, pieceId: number, position: Point, rotation = 0): PieceGroup {
    return { id, pieces: new Map([[pieceId, { x: 0, y: 0 }]]), position, rotation };
}

function makePairState(
    group1Center: Point,
    group1Rotation = 0,
    opts: { rotationMode?: GameState['rotationMode'] } = {},
): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    const group0 = makeGroupOf(10, 0, { x: 0, y: 0 });
    const group1 = makeCenteredGroup(11, 1, group1Center, group1Rotation);
    return makeGameState({
        pieces: [piece0, piece1],
        groups: [group0, group1],
        rotationMode: 'rotationMode' in opts ? opts.rotationMode : 'free',
    });
}

describe('buildProximityContext', () => {
    it('returns a context with the border candidates', () => {
        const state = makePairState({ x: 350, y: 50 });
        const ctx = buildProximityContext(state, 11, TOL);

        expect(ctx).not.toBeNull();
        expect(ctx!.groupId).toBe(11);
        expect(ctx!.candidates).toHaveLength(1);
        expect(ctx!.candidates[0].matePiece.id).toBe(0);
        expect(ctx!.tolerancePx).toBe(D);
        expect(ctx!.rotationToleranceDeg).toBe(T);
    });

    it('returns null unless rotation mode is free', () => {
        expect(buildProximityContext(makePairState({ x: 350, y: 50 }, 0, { rotationMode: 'none' }), 11, TOL)).toBeNull();
        expect(buildProximityContext(makePairState({ x: 350, y: 50 }, 0, { rotationMode: 'quarter-turn' }), 11, TOL)).toBeNull();
        expect(buildProximityContext(makePairState({ x: 350, y: 50 }, 0, { rotationMode: undefined }), 11, TOL)).toBeNull();
    });

    it('returns null for an unknown group', () => {
        expect(buildProximityContext(makePairState({ x: 350, y: 50 }), 99, TOL)).toBeNull();
    });

    it('returns null when the group has no cross-group mates', () => {
        const { piece0, piece1 } = makeMatedPiecePair();
        const merged: PieceGroup = {
            id: 10,
            pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        };
        const state = makeGameState({
            pieces: [piece0, piece1],
            groups: [merged],
            rotationMode: 'free',
        });

        expect(buildProximityContext(state, 10, TOL)).toBeNull();
    });

    it('returns null for a non-positive tolerance', () => {
        expect(buildProximityContext(makePairState({ x: 170, y: 50 }), 11, { ...TOL, tolerancePx: 0 })).toBeNull();
    });

    it('returns null for a non-positive rotation tolerance', () => {
        expect(buildProximityContext(makePairState({ x: 170, y: 50 }), 11, { ...TOL, rotationToleranceDeg: 0 })).toBeNull();
    });

    it('returns null for non-finite tolerances (corrupted-state hardening)', () => {
        const state = () => makePairState({ x: 170, y: 50 });
        expect(buildProximityContext(state(), 11, { ...TOL, tolerancePx: NaN })).toBeNull();
        expect(buildProximityContext(state(), 11, { ...TOL, tolerancePx: Infinity })).toBeNull();
        expect(buildProximityContext(state(), 11, { ...TOL, rotationToleranceDeg: NaN })).toBeNull();
        expect(buildProximityContext(state(), 11, { ...TOL, rotationToleranceDeg: Infinity })).toBeNull();
    });

    it('restricts candidates to the anchor piece when one is given', () => {
        const { state } = makeTwoMatedEndsRow(1);

        const anchored = buildProximityContext(state, 11, TOL, 5);
        expect(anchored!.candidates).toHaveLength(1);
        expect(anchored!.candidates[0].piece.id).toBe(5);

        expect(buildProximityContext(state, 11, TOL, 3)).toBeNull();
    });
});

function makeComputeSetup(center: Point, rotation: number): { state: GameState; ctx: ProximityContext } {
    const state = makePairState(center, rotation);
    const ctx = buildProximityContext(state, 11, TOL);
    if (!ctx) throw new Error('expected a proximity context');
    return { state, ctx };
}

function rampCenter(fraction: number): Point {
    return { x: 150 + D * (F + fraction * (1 - F)), y: 50 };
}

function rampStep(fromFraction: number, toFraction: number): number {
    return D * (toFraction - fromFraction) * (1 - F);
}

function makeRowState(closest: 'left' | 'right'): { state: GameState; ctx: ProximityContext } {
    const { piece0, piece1 } = makeMatedPiecePair();
    const rightMate = { id: 2, matePieceId: 2, mateEdgeId: 3, path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } };
    piece1.edges[1] = rightMate;
    const piece2 = makePiece({ id: 2, edges: [
        { id: 16, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
        { id: 17, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } },
        { id: 18, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 100 }, end: { x: 0, y: 100 } },
        { id: 3, matePieceId: 1, mateEdgeId: 2, path: '', start: { x: 0, y: 100 }, end: { x: 0, y: 0 } },
    ] });

    const dClose = D * (F + 0.25 * (1 - F));
    const dFar = D * (F + 0.5 * (1 - F));
    const group1Center = closest === 'right'
        ? { x: 150 + dFar, y: 50 }
        : { x: 150 + dClose, y: 50 };
    const group2Position = closest === 'right'
        ? { x: (150 + dFar) - dClose + 50, y: 0 }
        : { x: (150 + dClose) - dFar + 50, y: 0 };
    const group0 = makeGroupOf(10, 0, { x: 0, y: 0 });
    const group1 = makeCenteredGroup(11, 1, group1Center, 16);
    const group2 = makeGroupOf(12, 2, group2Position);
    const state = makeGameState({
        pieces: [piece0, piece1, piece2],
        groups: [group0, group1, group2],
        rotationMode: 'free',
    });
    const ctx = buildProximityContext(state, 11, TOL);
    if (!ctx) throw new Error('expected a proximity context');
    return { state, ctx };
}

describe('computeSnapProximityRotation', () => {
    it('returns null when the group is beyond the snap distance', () => {
        const { state, ctx } = makeComputeSetup({ x: 150 + D + 5, y: 50 }, 18);
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();
    });

    it('returns null when the rotation is beyond the rotation tolerance', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(0.5), T + 5);
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();
    });

    it('returns null when the angular error is already under the cap (no jump on zone entry)', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(0.75), 10);
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();
    });

    it('rotates the error down to the distance-scaled cap, and is idempotent at rest', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(0.5), 18);
        const result = computeSnapProximityRotation(state, ctx);
        expect(result!.deltaDeg).toBeCloseTo(-8);

        rotateGroup(getGroup(state, 11), state.piecesById, result!.deltaDeg, result!.pivotLocal);
        expect(getGroup(state, 11).rotation).toBeCloseTo(10);
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();
    });

    it('fully aligns at the completion distance (F·D)', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(0), 15);
        expect(computeSnapProximityRotation(state, ctx)!.deltaDeg).toBeCloseTo(-15);
    });

    it('stays fully aligned across the inner plateau (below the completion distance)', () => {
        const { state, ctx } = makeComputeSetup({ x: 150 + (D * F) / 2, y: 50 }, 15);
        expect(computeSnapProximityRotation(state, ctx)!.deltaDeg).toBeCloseTo(-15);
    });

    it('leaves the full tolerance uncorrected at the zone edge (no jump on entry)', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(1), T);
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();
    });

    it('is wrap-aware: rotations just below 360° rotate forward through 0°', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(0.5), 342);
        expect(computeSnapProximityRotation(state, ctx)!.deltaDeg).toBeCloseTo(8);
    });

    it('never rotates back as the distance increases again (one-way ratchet)', () => {
        const { state, ctx } = makeComputeSetup(rampCenter(0.5), 18);
        const group = getGroup(state, 11);

        const result = computeSnapProximityRotation(state, ctx)!;
        rotateGroup(group, state.piecesById, result.deltaDeg, result.pivotLocal);
        expect(group.rotation).toBeCloseTo(10);

        group.position = { ...group.position, x: group.position.x + rampStep(0.5, 0.75) };
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();
        expect(group.rotation).toBeCloseTo(10);
    });

    it.each(['left', 'right'] as const)(
        'the closest qualifying mate wins (%s mate closest)',
        (closest) => {
            const { state, ctx } = makeRowState(closest);
            expect(computeSnapProximityRotation(state, ctx)!.deltaDeg).toBeCloseTo(-11);
        },
    );
});

const WIDE_TOL = { tolerancePx: 18, rotationToleranceDeg: 10 };

function makeTwoMatedEndsRowCtx(closest: 1 | 5): { state: GameState; ctx: ProximityContext } {
    const { state } = makeTwoMatedEndsRow(closest);
    const ctx = buildProximityContext(state, 11, WIDE_TOL);
    if (!ctx) throw new Error('expected a proximity context');
    return { state, ctx };
}

describe('piece-anchored assist pivot (issue #530)', () => {
    it('engages for a wide group flush at one piece and pivots on that piece', () => {
        const { state } = makeWideRowScenario(8);
        const ctx = buildProximityContext(state, 11, WIDE_TOL);
        expect(ctx).not.toBeNull();

        const result = computeSnapProximityRotation(state, ctx!);
        expect(result!.deltaDeg).toBeCloseTo(-8);
        expect(result!.pivotLocal.x).toBeCloseTo(50);
        expect(result!.pivotLocal.y).toBeCloseTo(50);

        rotateGroup(getGroup(state, 11), state.piecesById, result!.deltaDeg, result!.pivotLocal);
        expect(getGroup(state, 11).rotation).toBeCloseTo(0);
        expect(computeSnapProximityRotation(state, ctx!)).toBeNull();
    });

    it.each([1, 5] as const)(
        'pivots on the closest qualifying candidate, not the last one (piece %i closest)',
        (closest) => {
            const { state, ctx } = makeTwoMatedEndsRowCtx(closest);

            const result = computeSnapProximityRotation(state, ctx)!;
            expect(result.deltaDeg).toBeCloseTo(-5.5);
            expect(result.pivotLocal.x).toBeCloseTo(closest === 1 ? 50 : 450);
            expect(result.pivotLocal.y).toBeCloseTo(50);
        },
    );
});

describe('mates that may not be snapped to', () => {
    it('are passed over for the next best, from the moment the predicate turns them down', () => {
        const { state } = makeTwoMatedEndsRow(1);
        const barred = new Set<number>();
        const ctx = buildProximityContext(state, 11, TOL, undefined, (id) => !barred.has(id))!;
        const group = getGroup(state, 11);
        const winner = () => selectStickyWinner(state, group, ctx)?.candidate;

        const closest = winner()!;
        expect(closest.piece.id).toBe(1);
        barred.add(closest.mateGroup.id);
        const next = winner()!;
        expect(next.piece.id).toBe(5);
        barred.add(next.mateGroup.id);
        expect(winner()).toBeUndefined();
    });
});

describe('a dragged group that changed after the drag began', () => {
    function draggedRow() {
        const { state } = makeTwoMatedEndsRow(1);
        const ctx = buildProximityContext(state, 11, TOL)!;
        const group = getGroup(state, 11);
        const winner = () => selectStickyWinner(state, group, ctx)?.candidate.piece.id;
        return { state, group, winner };
    }

    it('passes over a piece it has lost', () => {
        const { group, winner } = draggedRow();
        expect(winner()).toBe(1);

        group.pieces.delete(1);

        expect(winner()).toBe(5);
    });

    it('passes over a mate it has taken in', () => {
        const { state, group, winner } = draggedRow();

        group.pieces.set(0, { x: -100, y: 0 });
        state.pieceToGroup.set(0, group);

        expect(winner()).toBe(5);
    });
});

describe('sticky winner latch', () => {
    it('keeps the latched candidate while it qualifies, even when another becomes closer', () => {
        const { state, ctx } = makeTwoMatedEndsRowCtx(1);
        expect(computeSnapProximityRotation(state, ctx)!.pivotLocal.x).toBeCloseTo(50);

        const group = getGroup(state, 11);
        group.position = { ...group.position, x: group.position.x + 5.4 };

        const result = computeSnapProximityRotation(state, ctx)!;
        expect(result.pivotLocal.x).toBeCloseTo(50);
        expect(result.deltaDeg).toBeCloseTo(-1.75);
    });

    it('clears the latch when nothing qualifies, re-picking fresh on return', () => {
        const { state, ctx } = makeTwoMatedEndsRowCtx(1);
        expect(computeSnapProximityRotation(state, ctx)!.pivotLocal.x).toBeCloseTo(50);

        const group = getGroup(state, 11);
        group.position = { ...group.position, y: group.position.y + 30 };
        expect(computeSnapProximityRotation(state, ctx)).toBeNull();

        group.position = { ...group.position, y: group.position.y - 30, x: group.position.x + 5.4 };
        expect(computeSnapProximityRotation(state, ctx)!.pivotLocal.x).toBeCloseTo(450);
    });

    it('declines a corrupt candidate (NaN distance) instead of latching it', () => {
        const { state, ctx } = makeTwoMatedEndsRowCtx(1);
        getPiece(state, 1).edges[0].path = 'M 1e999 0 L 0 0';

        const result = computeSnapProximityRotation(state, ctx)!;
        expect(result.pivotLocal.x).toBeCloseTo(450);
        expect(result.deltaDeg).toBeCloseTo(-3);
    });

    it('re-latches onto the best qualifying candidate only when the latched one stops qualifying', () => {
        const { state, ctx } = makeTwoMatedEndsRowCtx(1);
        expect(computeSnapProximityRotation(state, ctx)!.pivotLocal.x).toBeCloseTo(50);

        const group = getGroup(state, 11);
        group.position = { ...group.position, x: group.position.x + 12 };

        const rearmed = computeSnapProximityRotation(state, ctx)!;
        expect(rearmed.pivotLocal.x).toBeCloseTo(450);
        expect(rearmed.deltaDeg).toBeCloseTo(-8);

        group.position = { ...group.position, x: group.position.x - 12 };
        expect(computeSnapProximityRotation(state, ctx)!.pivotLocal.x).toBeCloseTo(450);
    });
});

describe('computeSnapProximityRotation on legacy-Classic geometry', () => {
    it('leaves every mate distance unchanged after the applied rotation because the pivot is the tab-inclusive piece center that measurement simulates', () => {
        const scenarios = makeLegacyClassicMateScenarios(8, { x: 2, y: -1.5 });
        expect(scenarios.length).toBeGreaterThan(30);

        let worstShift = 0;
        for (const s of scenarios) {
            const ctx = buildProximityContext(s.state, s.movedGroup.id, WIDE_TOL);
            expect(ctx).not.toBeNull();
            const distances = () => getBorderEdges(s.movedGroup, s.state).map((c) =>
                measureEdgeAlignment(
                    c.piece, c.edge, s.movedGroup, c.matePiece, c.mateEdge, c.mateGroup,
                ).distance);
            const before = distances();

            const result = computeSnapProximityRotation(s.state, ctx!);
            expect(result).not.toBeNull();
            rotateGroup(s.movedGroup, s.state.piecesById, result!.deltaDeg, result!.pivotLocal);

            const after = distances();
            before.forEach((d, i) => {
                worstShift = Math.max(worstShift, Math.abs(d - after[i]));
            });
        }
        expect(worstShift).toBeLessThan(1e-6);
    });
});
