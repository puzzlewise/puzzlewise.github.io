import { describe, it, expect } from 'vitest';
import type { GameState, PieceGroup, Point } from '../model/types.js';
import { makeCenteredGroup, makeGameState, makeMatedPiecePair, makePiece, makeTwoMatedEndsRow, makeWideRowScenario } from '../test-helpers/fixtures.js';
import { buildProximityContext, type ProximityContext } from './snap-proximity-context.js';
import { computeSnapProximityTranslation } from './snap-proximity-position.js';
import { getGroup, moveGroup, rotatePoint } from '../model/helpers.js';

const D = 40;
const T = 20;
const TOL = { tolerancePx: D, rotationToleranceDeg: T };

function makeGroupOf(id: number, pieceId: number, position: Point, rotation = 0): PieceGroup {
    return { id, pieces: new Map([[pieceId, { x: 0, y: 0 }]]), position, rotation };
}

function makePairState(group1Center: Point, group1Rotation = 0): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    const group0 = makeGroupOf(10, 0, { x: 0, y: 0 });
    const group1 = makeCenteredGroup(11, 1, group1Center, group1Rotation);
    return makeGameState({
        pieces: [piece0, piece1],
        groups: [group0, group1],
        rotationMode: 'free',
    });
}

function makeSetup(center: Point, rotation: number): { state: GameState; ctx: ProximityContext } {
    const state = makePairState(center, rotation);
    const ctx = buildProximityContext(state, 11, TOL);
    if (!ctx) throw new Error('expected a proximity context');
    return { state, ctx };
}

describe('computeSnapProximityTranslation', () => {
    it('returns null when the group is beyond the snap distance', () => {
        const { state, ctx } = makeSetup({ x: 150 + D + 5, y: 50 }, 5);
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();
    });

    it('returns null when the context targets an unknown group', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, 5);
        expect(computeSnapProximityTranslation(state, { ...ctx, groupId: 999 })).toBeNull();
    });

    it('returns null near the distance boundary at the rotation edge (no jump on entry)', () => {
        const { state, ctx } = makeSetup({ x: 150 + D - 1, y: 50 }, T);
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();
    });

    it('translates diagonally when the misalignment is not axis-aligned', () => {
        const { state, ctx } = makeSetup({ x: 150 + 12, y: 50 + 16 }, 5);
        const delta = computeSnapProximityTranslation(state, ctx);
        expect(delta).not.toBeNull();
        expect(delta!.x).toBeCloseTo(-6);
        expect(delta!.y).toBeCloseTo(-8);
    });

    it('returns null when the rotation is beyond the rotation tolerance', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, T + 5);
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();
    });

    it('returns null at the rotation-tolerance edge (no jump on entry)', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, T);
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();
    });

    it('translates toward the placement as rotation improves, tracking the cap', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, 5);
        const delta = computeSnapProximityTranslation(state, ctx);
        expect(delta).not.toBeNull();
        expect(delta!.x).toBeCloseTo(-10);
        expect(delta!.y).toBeCloseTo(0);
    });

    it('applies the full snapDelta at exactly-correct rotation (θ = 0)', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, 0);
        const delta = computeSnapProximityTranslation(state, ctx);
        expect(delta).not.toBeNull();
        expect(delta!.x).toBeCloseTo(-20);
        expect(delta!.y).toBeCloseTo(0);
    });

    it('is idempotent at rest: re-evaluating after applying the delta returns null', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, 5);
        const delta = computeSnapProximityTranslation(state, ctx)!;
        moveGroup(getGroup(state, 11), delta);
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();
    });

    it('never moves back as the rotation worsens again (one-way ratchet)', () => {
        const { state, ctx } = makeSetup({ x: 170, y: 50 }, 5);
        const group = getGroup(state, 11);
        const initialX = 170 - rotatePoint({ x: 50, y: 50 }, 5).x;
        moveGroup(group, computeSnapProximityTranslation(state, ctx)!);
        const heldX = group.position.x;
        expect(heldX).toBeCloseTo(initialX - 10);

        group.rotation = 10;
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();
        expect(group.position.x).toBeCloseTo(heldX);
    });

    it.each(['left', 'right'] as const)(
        'the closest qualifying mate wins (%s mate closest)',
        (closest) => {
            const { state, ctx } = makeRowState(closest);
            const delta = computeSnapProximityTranslation(state, ctx);
            expect(delta).not.toBeNull();
            expect(delta!.x).toBeCloseTo(closest === 'left' ? -8 : 8);
            expect(delta!.y).toBeCloseTo(0);
        },
    );
});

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

    const group1CenterX = closest === 'left' ? 174 : 182;
    const group2X = 206 + 50;
    const group0 = makeGroupOf(10, 0, { x: 0, y: 0 });
    const group1 = makeCenteredGroup(11, 1, { x: group1CenterX, y: 50 }, 8);
    const group2 = makeGroupOf(12, 2, { x: group2X, y: 0 });
    const state = makeGameState({
        pieces: [piece0, piece1, piece2],
        groups: [group0, group1, group2],
        rotationMode: 'free',
    });
    const ctx = buildProximityContext(state, 11, TOL);
    if (!ctx) throw new Error('expected a proximity context');
    return { state, ctx };
}

describe('multi-piece groups (piece-anchored measurement)', () => {
    it('slides a wide group toward its mate and stops at the cap', () => {
        const { state, movedGroup } = makeWideRowScenario(2);
        movedGroup.position = { ...movedGroup.position, x: movedGroup.position.x + 10 };
        const ctx = buildProximityContext(
            state, 11, { tolerancePx: 18, rotationToleranceDeg: 10 },
        );
        expect(ctx).not.toBeNull();

        const delta = computeSnapProximityTranslation(state, ctx!);
        expect(delta!.x).toBeCloseTo(-6.4);
        expect(delta!.y).toBeCloseTo(0);

        moveGroup(getGroup(state, 11), delta!);
        expect(computeSnapProximityTranslation(state, ctx!)).toBeNull();
    });
});

describe('sticky winner latch', () => {
    function makeCtx(): { state: GameState; ctx: ProximityContext } {
        const { state } = makeTwoMatedEndsRow(1);
        const ctx = buildProximityContext(
            state, 11, { tolerancePx: 18, rotationToleranceDeg: 10 },
        );
        if (!ctx) throw new Error('expected a proximity context');
        return { state, ctx };
    }

    it('slides toward the latched mate, not a closer one that appears mid-gesture', () => {
        const { state, ctx } = makeCtx();
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();

        const group = getGroup(state, 11);
        group.position = { ...group.position, x: group.position.x + 7.5 };

        const delta = computeSnapProximityTranslation(state, ctx)!;
        expect(delta.x).toBeCloseTo(-0.3);
        expect(delta.y).toBeCloseTo(0);
    });

    it('re-latches only when the latched mate stops qualifying', () => {
        const { state, ctx } = makeCtx();
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();

        const group = getGroup(state, 11);
        group.position = { ...group.position, x: group.position.x + 12 };
        expect(computeSnapProximityTranslation(state, ctx)).toBeNull();

        group.position = { ...group.position, x: group.position.x - 16 };
        const delta = computeSnapProximityTranslation(state, ctx)!;
        expect(delta.x).toBeCloseTo(0.4);
        expect(delta.y).toBeCloseTo(0);
    });
});
