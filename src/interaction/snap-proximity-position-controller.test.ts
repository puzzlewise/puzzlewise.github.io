import { describe, it, expect, vi } from 'vitest';
import type { GameState, Point } from '../model/types.js';
import { makeCenteredGroup, makeGameState, makeMatedPiecePair, makeTwoMatedEndsRow } from '../test-helpers/fixtures.js';
import { getBorderEdges, getGroup, rotatePoint } from '../model/helpers.js';
import { rotateGroup } from '../game/rotate-group.js';
import { detectMerges, measureEdgeAlignment } from '../game/merge-detection.js';
import { pickManualRotationPivot } from '../game/rotation-pivot.js';
import { SnapProximityPositionController } from './snap-proximity-position-controller.js';

const D = 40;
const T = 20;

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

function makeController(state: GameState): {
    controller: SnapProximityPositionController;
    flushFrame: () => void;
} {
    let pending: Array<() => void> = [];
    const controller = new SnapProximityPositionController({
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

describe('SnapProximityPositionController', () => {
    it('translates the group toward alignment on rotate', () => {
        const state = makePairState({ x: 170, y: 50 }, 5);
        const { controller } = makeController(state);
        const startX = getGroup(state, 11).position.x;

        controller.start(11);
        controller.onGroupRotated();

        expect(getGroup(state, 11).position.x - startX).toBeCloseTo(-10);
    });

    it('does nothing before start() or after stop()', () => {
        const state = makePairState({ x: 170, y: 50 }, 5);
        const { controller, flushFrame } = makeController(state);
        const startX = getGroup(state, 11).position.x;

        controller.onGroupRotated();
        expect(getGroup(state, 11).position.x).toBeCloseTo(startX);

        controller.start(11);
        controller.stop();
        flushFrame();
        controller.onGroupRotated();
        expect(getGroup(state, 11).position.x).toBeCloseTo(startX);
    });

    it('does nothing when rotation mode is not free', () => {
        const state = makePairState({ x: 170, y: 50 }, 5, 'quarter-turn');
        const { controller } = makeController(state);
        const startX = getGroup(state, 11).position.x;

        controller.start(11);
        controller.onGroupRotated();

        expect(getGroup(state, 11).position.x).toBeCloseTo(startX);
    });

    it('builds no context when there is no game', () => {
        const state = makePairState({ x: 170, y: 50 }, 5);
        let live: GameState | undefined;
        const getTolerances = vi.fn(() => ({ tolerancePx: D, rotationToleranceDeg: T }));
        const controller = new SnapProximityPositionController({
            getState: () => live,
            getTolerances,
            scheduleFrame: () => {},
        });
        const startX = getGroup(state, 11).position.x;

        controller.start(11);

        expect(getTolerances).not.toHaveBeenCalled();

        live = state;
        controller.onGroupRotated();
        expect(getGroup(state, 11).position.x).toBeCloseTo(startX);
    });

    it('stops moving the group if the game goes away mid-gesture', () => {
        const state = makePairState({ x: 170, y: 50 }, 5);
        let live: GameState | undefined = state;
        const controller = new SnapProximityPositionController({
            getState: () => live,
            getTolerances: () => ({ tolerancePx: D, rotationToleranceDeg: T }),
            scheduleFrame: () => {},
        });
        const startX = getGroup(state, 11).position.x;

        controller.start(11);
        live = undefined;
        controller.onGroupRotated();

        expect(getGroup(state, 11).position.x).toBeCloseTo(startX);
    });

    it('evaluates at most once per frame, then resumes after the frame fires', () => {
        const state = makePairState({ x: 170, y: 50 }, 5);
        const { controller, flushFrame } = makeController(state);
        const group = getGroup(state, 11);
        const centerX = () =>
            group.position.x + rotatePoint({ x: 50, y: 50 }, group.rotation).x;
        const startCenterX = centerX();

        controller.start(11);
        controller.onGroupRotated();
        expect(centerX() - startCenterX).toBeCloseTo(-10);

        rotateGroup(group, state.piecesById, 2 - group.rotation);
        controller.onGroupRotated();
        expect(centerX() - startCenterX).toBeCloseTo(-10);

        flushFrame();
        controller.onGroupRotated();
        expect(centerX() - startCenterX).toBeCloseTo(-16);
    });

    it('anchored to the manual pivot piece, seats that piece instead of chasing another mate', () => {
        const { state } = makeTwoMatedEndsRow(5);
        const group12 = getGroup(state, 12);
        group12.rotation = 8;
        group12.position = { ...group12.position, y: group12.position.y - 4 };
        const group = getGroup(state, 11);

        const picked = pickManualRotationPivot(state, group, 18)!;
        expect(picked.pieceId).toBe(1);

        let pending: Array<() => void> = [];
        const controller = new SnapProximityPositionController({
            getState: () => state,
            getTolerances: () => ({ tolerancePx: 18, rotationToleranceDeg: 10 }),
            scheduleFrame: (cb) => { pending.push(cb); },
        });

        controller.start(11, picked.pieceId);
        for (let step = 0; step < 8; step++) {
            rotateGroup(group, state.piecesById, -1, picked.pivotLocal);
            controller.onGroupRotated();
            const cbs = pending;
            pending = [];
            for (const cb of cbs) cb();
        }

        expect(group.rotation).toBeCloseTo(0);
        const anchored = getBorderEdges(group, state).find((c) => c.piece.id === 1)!;
        const m = measureEdgeAlignment(
            anchored.piece, anchored.edge, group,
            anchored.matePiece, anchored.mateEdge, anchored.mateGroup,
        );
        expect(m.distance).toBeCloseTo(0);
        expect(detectMerges(11, state, 18, 10).some((c) => c.movedPiece.id === 1)).toBe(true);
    });
});
