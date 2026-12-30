import { describe, it, expect } from 'vitest';
import type { GameState, Point } from '../model/types.js';
import { makeCenteredGroup, makeGameState, makeMatedPiecePair, makePiece, makeWideRowScenario } from '../test-helpers/fixtures.js';
import { getGroup, getWorldPosition, replaceGroups } from '../model/helpers.js';
import { SnapProximityRotationController } from './snap-proximity-rotation-controller.js';
import { ROTATION_COMPLETE_AT_FRACTION as F } from '../game/snap-proximity-rotation.js';

const D = 40;
const T = 20;

function rampX(fraction: number): number {
    return 150 + D * (F + fraction * (1 - F));
}

function makePairState(
    center: Point,
    rotation: number,
    rotationMode: GameState['rotationMode'] = 'free',
): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    const group0 = makeCenteredGroup(10, 0, { x: 50, y: 50 });
    const group1 = makeCenteredGroup(11, 1, center, rotation);
    return makeGameState({ pieces: [piece0, piece1], groups: [group0, group1], rotationMode });
}

function frac(f: number): number {
    return D * (F + f * (1 - F));
}

function makeSingleBetweenTwoMates(): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    piece1.edges[1] = { id: 2, matePieceId: 2, mateEdgeId: 3, path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } };
    const piece2 = makePiece({ id: 2, edges: [
        { id: 16, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
        { id: 17, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } },
        { id: 18, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 100 }, end: { x: 0, y: 100 } },
        { id: 3, matePieceId: 1, mateEdgeId: 2, path: '', start: { x: 0, y: 100 }, end: { x: 0, y: 0 } },
    ] });
    const group0 = makeCenteredGroup(10, 0, { x: 50, y: 50 });
    const group1 = makeCenteredGroup(11, 1, { x: 150 + frac(0.25), y: 50 }, 16);
    const group2 = makeCenteredGroup(12, 2, { x: 250 + frac(0.25) + frac(0.5), y: 50 });
    return makeGameState({
        pieces: [piece0, piece1, piece2],
        groups: [group0, group1, group2],
        rotationMode: 'free',
    });
}

function makeController(state: GameState): {
    controller: SnapProximityRotationController;
    flushFrame: () => void;
} {
    let pending: Array<() => void> = [];
    const controller = new SnapProximityRotationController({
        getState: () => state,
        getTolerances: () => ({ tolerancePx: D, rotationToleranceDeg: T }),
        scheduleFrame: (cb) => { pending.push(cb); },
    });
    return {
        controller,
        flushFrame: () => {
            const cbs = pending;
            pending = [];
            for (const cb of cbs) cb();
        },
    };
}

describe('SnapProximityRotationController', () => {
    it('rotates the dragged group toward alignment on move', () => {
        const state = makePairState({ x: rampX(0.5), y: 50 }, 18);
        const { controller } = makeController(state);

        controller.start(11);
        controller.onGroupMoved();

        expect(getGroup(state, 11).rotation).toBeCloseTo(10);
    });

    it('does nothing before start() or after stop()', () => {
        const state = makePairState({ x: 170, y: 50 }, 18);
        const { controller, flushFrame } = makeController(state);

        controller.onGroupMoved();
        expect(getGroup(state, 11).rotation).toBeCloseTo(18);

        controller.start(11);
        controller.stop();
        flushFrame();
        controller.onGroupMoved();
        expect(getGroup(state, 11).rotation).toBeCloseTo(18);
    });

    it('does nothing when rotation mode is not free', () => {
        const state = makePairState({ x: 170, y: 50 }, 18, 'quarter-turn');
        const { controller } = makeController(state);

        controller.start(11);
        controller.onGroupMoved();

        expect(getGroup(state, 11).rotation).toBeCloseTo(18);
    });

    it('evaluates at most once per frame, then resumes after the frame fires', () => {
        const state = makePairState({ x: rampX(0.5), y: 50 }, 18);
        const { controller, flushFrame } = makeController(state);
        const group = getGroup(state, 11);

        controller.start(11);
        controller.onGroupMoved();
        expect(group.rotation).toBeCloseTo(10);

        group.position = { ...group.position, x: group.position.x + (rampX(0.25) - rampX(0.5)) };
        controller.onGroupMoved();
        expect(group.rotation).toBeCloseTo(10);

        flushFrame();
        controller.onGroupMoved();
        expect(group.rotation).toBeCloseTo(5);
    });

    it('re-picks the closest candidate on a new gesture instead of inheriting the latch', () => {
        const state = makeSingleBetweenTwoMates();
        const { controller, flushFrame } = makeController(state);
        const group = getGroup(state, 11);

        controller.start(11);
        controller.onGroupMoved();
        expect(group.rotation).toBeCloseTo(T * 0.25);

        flushFrame();
        group.position = { ...group.position, x: group.position.x + (frac(0.625) - frac(0.25)) };
        controller.onGroupMoved();
        expect(group.rotation).toBeCloseTo(T * 0.25);

        controller.stop();
        controller.start(11);
        controller.onGroupMoved();
        expect(group.rotation).toBeCloseTo(T * 0.125);
    });

    it('applies the correction around the winning piece (wide-group wiring)', () => {
        const { state } = makeWideRowScenario(8);
        const controller = new SnapProximityRotationController({
            getState: () => state,
            getTolerances: () => ({ tolerancePx: 18, rotationToleranceDeg: 10 }),
            scheduleFrame: () => {},
        });
        const before = getWorldPosition({ x: 50, y: 50 }, 1, getGroup(state, 11));

        controller.start(11);
        controller.onGroupMoved();

        const group = getGroup(state, 11);
        expect(group.rotation).toBeCloseTo(0);
        const after = getWorldPosition({ x: 50, y: 50 }, 1, group);
        expect(after.x).toBeCloseTo(before.x);
        expect(after.y).toBeCloseTo(before.y);
    });

    it('measures against the group that holds the mate now, after the table was replaced mid-gesture', () => {
        const state = makePairState({ x: rampX(0.5), y: 50 }, 16);
        const { controller } = makeController(state);
        controller.start(11);
        replaceGroups(state, [
            makeCenteredGroup(10, 0, { x: 5000, y: 5000 }),
            makeCenteredGroup(11, 1, { x: rampX(0.5), y: 50 }, 16),
        ]);

        controller.onGroupMoved();

        expect(getGroup(state, 11).rotation).toBe(16);
    });

    it('ignores a mate that joined the dragged group mid-gesture', () => {
        const state = makePairState({ x: rampX(0.5), y: 50 }, 16);
        const { controller } = makeController(state);
        controller.start(11);
        const joined = makeCenteredGroup(11, 1, { x: rampX(0.5), y: 50 }, 16);
        joined.pieces.set(0, { x: -150, y: -50 });
        replaceGroups(state, [joined]);

        controller.onGroupMoved();

        expect(joined.rotation).toBe(16);
    });
});
