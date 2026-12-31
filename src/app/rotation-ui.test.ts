/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock, type MockInstance } from 'vitest';
import type { GameState, Piece, PieceGroup } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import type { TableEdit } from '../game/table-edit.js';
import { RotationFocus, ViewportTransform } from '../interaction/index.js';
import { SnapProximityPositionController } from '../interaction/snap-proximity-position-controller.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import {
    makeGameState,
    makeCenteredGroup,
    makeMatedPiecePair,
    makePiece,
    makeRectPiece,
    makeTwoMatedEndsRow,
} from '../test-helpers/fixtures.js';
import { getGroup, getWorldPosition, localToWorld } from '../model/helpers.js';
import { getGroupLocalBounds } from '../game/index.js';
import {
    createRotateButtons,
    createRotateHandle,
    type RotateButtonsHandle,
    type RotateButtonsOptions,
    type RotateHandleHandle,
    type RotateHandleOptions,
} from '../ui/index.js';

vi.mock('../ui/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../ui/index.js')>();
    return {
        ...actual,
        createRotateButtons: vi.fn(() => ({
            show: vi.fn(),
            hide: vi.fn(),
            destroy: vi.fn(),
        })),
        createRotateHandle: vi.fn(() => ({
            show: vi.fn(),
            hide: vi.fn(),
            destroy: vi.fn(),
        })),
    };
});

import { createRotationUi } from './rotation-ui.js';
import { createTableEdits } from '../interaction/table-edits.js';

function lastButtonsHandle(): RotateButtonsHandle {
    const last = vi.mocked(createRotateButtons).mock.results.at(-1);
    if (!last) throw new Error('createRotateButtons was never called');
    return last.value;
}

function lastHandleHandle(): RotateHandleHandle {
    const last = vi.mocked(createRotateHandle).mock.results.at(-1);
    if (!last) throw new Error('createRotateHandle was never called');
    return last.value;
}

function buttonsOptions(): RotateButtonsOptions {
    const last = vi.mocked(createRotateButtons).mock.calls.at(-1);
    if (!last) throw new Error('createRotateButtons was never called');
    return last[0];
}

function handleOptions(): RotateHandleOptions {
    const last = vi.mocked(createRotateHandle).mock.calls.at(-1);
    if (!last) throw new Error('createRotateHandle was never called');
    return last[0];
}

function makeStateWithGroup(): GameState {
    const pieces = [makeRectPiece({ id: 0, width: 100, height: 100 })];
    const groups: PieceGroup[] = [makeCenteredGroup(9, 0, { x: 100, y: 100 })];
    return makeGameState({ pieces, groups });
}

function groupBoundsCenterWorld(state: GameState, groupId: number): { x: number; y: number } {
    const group = getGroup(state, groupId);
    const bounds = getGroupLocalBounds(group, state.piecesById);
    return localToWorld(
        { x: bounds.minX + bounds.width / 2, y: bounds.minY + bounds.height / 2 },
        group,
    );
}

function makeTabbedPiece(id: number): Piece {
    const [top, ...sides] = makeRectPiece({ id, width: 100, height: 100 }).edges;
    return makePiece({ id, edges: [{ ...top, path: 'M0,0 C30,-30 70,-30 100,0' }, ...sides] });
}

describe('createRotationUi', () => {
    let container: HTMLElement;
    let renderer: FakeRenderer;
    let viewportTransform: ViewportTransform;
    let rotationFocus: RotationFocus;
    let state: GameState | undefined;
    let save: Mock<(state: GameState) => void>;
    let applyMerge: Mock<
        (state: GameState, result: MergeResult, droppedGroupIds: readonly number[]) => boolean
    >;
    let onCompleted: Mock<(state: GameState) => void>;
    let edits: TableEdit[];
    let snapStart: MockInstance<SnapProximityPositionController['start']>;
    let snapStop: MockInstance<SnapProximityPositionController['stop']>;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
        snapStart = vi.spyOn(SnapProximityPositionController.prototype, 'start');
        snapStop = vi.spyOn(SnapProximityPositionController.prototype, 'stop');
        container = document.createElement('div');
        document.body.appendChild(container);
        renderer = createFakeRenderer();
        viewportTransform = new ViewportTransform();
        rotationFocus = new RotationFocus();
        state = makeStateWithGroup();
        save = vi.fn();
        applyMerge = vi.fn(() => false);
        onCompleted = vi.fn();
        edits = [];
    });

    afterEach(() => {
        vi.useRealTimers();
        snapStart.mockRestore();
        snapStop.mockRestore();
        container.remove();
    });

    function make({ canGrab, requestFrame }: Pick<Parameters<typeof createRotationUi>[0], 'canGrab' | 'requestFrame'> = {}) {
        const tableEdits = createTableEdits({ getState: () => state, renderer });
        tableEdits.setListener((edit) => edits.push(edit));
        return createRotationUi({
            container,
            renderer,
            viewportTransform,
            rotationFocus,
            getState: () => state,
            save,
            applyMerge,
            onCompleted,
            tableEdits,
            canGrab,
            requestFrame,
        });
    }

    describe('syncVisibility', () => {
        it('shows the quarter-turn buttons and hides the free handle', () => {
            const ui = make();
            ui.syncVisibility(makeGameState({ rotationMode: 'quarter-turn' }));

            expect(lastButtonsHandle().show).toHaveBeenCalledTimes(1);
            expect(lastButtonsHandle().hide).not.toHaveBeenCalled();
            expect(lastHandleHandle().hide).toHaveBeenCalledTimes(1);
            expect(lastHandleHandle().show).not.toHaveBeenCalled();
        });

        it('shows the free-rotate handle and hides the quarter-turn buttons', () => {
            const ui = make();
            ui.syncVisibility(makeGameState({ rotationMode: 'free' }));

            expect(lastHandleHandle().show).toHaveBeenCalledTimes(1);
            expect(lastHandleHandle().hide).not.toHaveBeenCalled();
            expect(lastButtonsHandle().hide).toHaveBeenCalledTimes(1);
            expect(lastButtonsHandle().show).not.toHaveBeenCalled();
        });

        it('hides both controls for a state with no rotation mode', () => {
            const ui = make();
            ui.syncVisibility(makeGameState());

            expect(lastButtonsHandle().hide).toHaveBeenCalledTimes(1);
            expect(lastButtonsHandle().show).not.toHaveBeenCalled();
            expect(lastHandleHandle().hide).toHaveBeenCalledTimes(1);
            expect(lastHandleHandle().show).not.toHaveBeenCalled();
        });

        it('tolerates being asked to sync with no game, hiding both controls', () => {
            const ui = make();
            expect(() => ui.syncVisibility(undefined)).not.toThrow();

            expect(lastButtonsHandle().hide).toHaveBeenCalledTimes(1);
            expect(lastHandleHandle().hide).toHaveBeenCalledTimes(1);
        });

        it('survives being called detached from the returned object', () => {
            const ui = make();
            const { syncVisibility } = ui;

            syncVisibility(makeGameState({ rotationMode: 'quarter-turn' }));

            expect(lastButtonsHandle().show).toHaveBeenCalledTimes(1);
            expect(lastHandleHandle().hide).toHaveBeenCalledTimes(1);
        });
    });

    describe('getFocusedGroupScreenBounds', () => {
        it('is handed to both controls', () => {
            make();

            expect(buttonsOptions().getFocusedGroupScreenBounds).toBe(
                handleOptions().getFocusedGroupScreenBounds,
            );
        });

        it('returns null for a group that is gone', () => {
            make();
            expect(buttonsOptions().getFocusedGroupScreenBounds(4242)).toBeNull();
        });

        it('returns null when there is no game at all', () => {
            make();
            state = undefined;
            expect(buttonsOptions().getFocusedGroupScreenBounds(9)).toBeNull();
        });

        it('projects a live group into screen space', () => {
            make();
            const bounds = buttonsOptions().getFocusedGroupScreenBounds(9);

            expect(bounds).not.toBeNull();
            expect(bounds).toEqual({ left: 50, top: 50, right: 150, bottom: 150 });
        });
    });

    describe('quarter-turn rotation', () => {
        it('rotates the group, re-renders and saves', () => {
            make();

            buttonsOptions().onRotate(9, 'cw');

            expect(state!.groupsById.get(9)!.rotation).toBe(90);
            expect(renderer.renderState).toHaveBeenCalledWith(state);
            expect(save).toHaveBeenCalledWith(state);
        });

        it('rotates counter-clockwise for a ccw tap', () => {
            make();
            buttonsOptions().onRotate(9, 'ccw');

            expect(state!.groupsById.get(9)!.rotation).toBe(270);
        });

        it('does nothing with no game', () => {
            make();
            state = undefined;

            expect(() => buttonsOptions().onRotate(9, 'cw')).not.toThrow();
            expect(save).not.toHaveBeenCalled();
        });

        it('does nothing for a group that is gone', () => {
            make();

            buttonsOptions().onRotate(4242, 'cw');

            expect(renderer.renderState).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalled();
        });
    });

    describe('free rotation', () => {
        it('rotates by the drag delta and re-renders without saving', () => {
            make();

            handleOptions().onRotate(9, 12);
            vi.advanceTimersToNextFrame();

            expect(state!.groupsById.get(9)!.rotation).toBe(12);
            expect(renderer.renderState).toHaveBeenCalledWith(state);
            expect(save).not.toHaveBeenCalled();
        });

        it('asks a given frame requester to render a handle move', () => {
            const requested: Array<(now: number) => void> = [];
            make({
                requestFrame: (run) => {
                    requested.push(run);
                    return () => {};
                },
            });

            handleOptions().onRotate(9, 5);
            expect(requested).toHaveLength(1);
            expect(renderer.renderState).not.toHaveBeenCalled();

            requested[0](0);
            expect(renderer.renderState).toHaveBeenCalledTimes(1);
        });

        it('renders several handle moves in one frame once, on that frame', () => {
            make();

            handleOptions().onRotate(9, 5);
            handleOptions().onRotate(9, 5);
            handleOptions().onRotate(9, 5);
            expect(renderer.renderState).not.toHaveBeenCalled();
            vi.advanceTimersToNextFrame();

            expect(renderer.renderState).toHaveBeenCalledTimes(1);
            expect(state!.groupsById.get(9)!.rotation).toBe(15);
        });

        it.each([
            ['commits', () => handleOptions().onCommit(9)],
            ['is canceled', () => handleOptions().onRotateEnd(9)],
        ])('renders a pending move at once when the drag %s, and not again on the next frame', (_, end) => {
            make();

            handleOptions().onRotate(9, 12);

            end();
            expect(renderer.renderState).toHaveBeenCalledTimes(1);
            vi.advanceTimersToNextFrame();

            expect(renderer.renderState).toHaveBeenCalledTimes(1);
        });

        it('does not open a snap-proximity gesture when no mate is in range', () => {
            make();

            handleOptions().onRotateStart(9);

            expect(snapStart).not.toHaveBeenCalled();
        });

        it('anchors the snap-proximity gesture to the manual pivot piece', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            handleOptions().onRotateStart(11);

            expect(snapStart).toHaveBeenCalledWith(11, 1);
        });

        it('slides toward the mate on the player\'s active tolerances, not the default merge distance and rotation', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 175, y: 50 }, 15),
                ],
                rotationMode: 'free',
            });
            make();

            handleOptions().onRotateStart(11);
            handleOptions().onRotate(11, -5);

            const center = getWorldPosition({ x: 50, y: 50 }, 1, getGroup(state!, 11));
            expect(center.x).toBeLessThan(170);
        });

        it('declines a rotate start with no game, without opening a gesture', () => {
            make();
            state = undefined;

            expect(handleOptions().onRotateStart(9)).toBeNull();

            expect(snapStart).not.toHaveBeenCalled();
        });

        it('declines a rotate start for a group that is gone', () => {
            make();

            expect(handleOptions().onRotateStart(4242)).toBeNull();

            expect(snapStart).not.toHaveBeenCalled();
        });

        it('closes the snap-proximity gesture when the drag ends', () => {
            make();

            handleOptions().onRotateEnd(9);

            expect(snapStop).toHaveBeenCalledTimes(1);
        });

        it('reports the focused group rotation, and null once it is gone', () => {
            make();
            state!.groupsById.get(9)!.rotation = 45;

            expect(handleOptions().getGroupRotationDegrees(9)).toBe(45);
            expect(handleOptions().getGroupRotationDegrees(4242)).toBeNull();
        });
    });

    describe('drag pivot (onRotateStart return value)', () => {
        it('pivots about the tab-inclusive bounds center, in world space', () => {
            const pieces = [makeTabbedPiece(0)];
            const groups: PieceGroup[] = [
                { id: 9, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 200, y: 300 }, rotation: 90 },
            ];
            state = makeGameState({ pieces, groups });
            make();

            expect(handleOptions().onRotateStart(9)).toEqual({ x: 165, y: 350 });
        });
    });

    describe('manual rotation pivot latch', () => {
        it('onRotateStart returns the nearest mated piece center when in range', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            const pivot = handleOptions().onRotateStart(11);
            expect(pivot!.x).toBeCloseTo(150);
            expect(pivot!.y).toBeCloseTo(50);
        });

        it('free rotation pivots on the piece latched at drag start', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            handleOptions().onRotateStart(11);
            handleOptions().onRotate(11, 30);

            const center = getWorldPosition({ x: 50, y: 50 }, 1, getGroup(state!, 11));
            expect(center.x).toBeCloseTo(150);
            expect(center.y).toBeCloseTo(50);
        });

        it('keeps the pivot picked at drag start when another mate becomes closer mid-gesture because re-picking would move the pivot under the pointer', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            handleOptions().onRotateStart(11);
            const group = getGroup(state!, 11);
            group.position = { ...group.position, x: group.position.x + 12 };

            const before = getWorldPosition({ x: 50, y: 50 }, 1, group);
            handleOptions().onRotate(11, 30);
            const after = getWorldPosition({ x: 50, y: 50 }, 1, group);

            expect(after.x).toBeCloseTo(before.x);
            expect(after.y).toBeCloseTo(before.y);
        });

        it('keeps pivoting on the piece latched at drag start after the mates move out of range mid-drag', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            handleOptions().onRotateStart(11);
            for (const mateGroupId of [10, 12]) {
                getGroup(state!, mateGroupId).position.x += 1000;
            }
            handleOptions().onRotate(11, 30);

            const center = getWorldPosition({ x: 50, y: 50 }, 1, getGroup(state!, 11));
            expect(center.x).toBeCloseTo(150);
            expect(center.y).toBeCloseTo(50);
        });

        it('never applies the latch to a group it was not computed for', () => {
            state = makeTwoMatedEndsRow(5).state;
            make();

            handleOptions().onRotateStart(11);

            const before = groupBoundsCenterWorld(state!, 10);
            handleOptions().onRotate(10, 30);
            const after = groupBoundsCenterWorld(state!, 10);

            expect(after.x).toBeCloseTo(before.x);
            expect(after.y).toBeCloseTo(before.y);
        });

        it('releases the latch when the drag ends', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            handleOptions().onRotateStart(11);
            handleOptions().onRotateEnd(11);

            const before = groupBoundsCenterWorld(state!, 11);
            handleOptions().onRotate(11, 30);
            const after = groupBoundsCenterWorld(state!, 11);

            expect(after.x).toBeCloseTo(before.x);
            expect(after.y).toBeCloseTo(before.y);
        });

        it('quarter-turn taps always pivot on the group center, even near a mate', () => {
            state = makeTwoMatedEndsRow(1).state;
            make();

            const before = groupBoundsCenterWorld(state!, 11);
            buttonsOptions().onRotate(11, 'cw');
            const after = groupBoundsCenterWorld(state!, 11);

            expect(after.x).toBeCloseTo(before.x);
            expect(after.y).toBeCloseTo(before.y);
        });
    });

    describe('commit', () => {
        it('hands a merge off to applyMerge and saves', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 150, y: 50 }),
                ],
                rotationMode: 'free',
            });
            make();

            handleOptions().onCommit(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
            const [mergedState, result, droppedIds] = applyMerge.mock.calls[0];
            expect(mergedState).toBe(state);
            expect(droppedIds).toEqual([result.group.id]);
            expect(save).toHaveBeenCalledWith(state);
        });

        function useMatedPair(): void {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 150, y: 50 }),
                ],
                rotationMode: 'free',
            });
        }

        it('runs the completion after the commit is out and before the save', () => {
            useMatedPair();
            make();
            applyMerge.mockReturnValue(true);
            let editsWhenCompleted = -1;
            onCompleted.mockImplementation(() => {
                editsWhenCompleted = edits.length;
            });

            handleOptions().onCommit(11);

            expect(onCompleted).toHaveBeenCalledExactlyOnceWith(state);
            expect(editsWhenCompleted).toBe(1);
            expect(save.mock.invocationCallOrder[0])
                .toBeGreaterThan(onCompleted.mock.invocationCallOrder[0]);
        });

        it('does not run the completion for a merge that leaves the puzzle unfinished', () => {
            useMatedPair();
            make();

            handleOptions().onCommit(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
            expect(onCompleted).not.toHaveBeenCalled();
        });

        it.each([
            ['distance', { x: 175, y: 50 }, 0],
            ['rotation', { x: 150, y: 50 }, 15],
        ])('merges on the player\'s active %s tolerance, not processDrop\'s default', (_, center, rotation) => {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, center, rotation),
                ],
                rotationMode: 'free',
            });
            make();

            handleOptions().onCommit(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
        });

        it('saves without a merge when the drop lands nowhere', () => {
            make();

            handleOptions().onCommit(9);

            expect(applyMerge).not.toHaveBeenCalled();
            expect(save).toHaveBeenCalledWith(state);
        });

        it('does nothing with no game', () => {
            make();
            state = undefined;

            expect(() => handleOptions().onCommit(9)).not.toThrow();
            expect(applyMerge).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalled();
        });
    });

    describe('table edits', () => {
        it('reports a rotate-button press as one commit of the rotated group', () => {
            make();

            buttonsOptions().onRotate(9, 'cw');

            expect(edits).toEqual([
                expect.objectContaining({
                    kind: 'commit',
                    groups: [expect.objectContaining({ id: 9, rotation: 90 })],
                    merges: [],
                    released: [9],
                }),
            ]);
        });

        it('reports a handle rotation as hold without raise, moves, then one commit', () => {
            make();

            handleOptions().onRotateStart(9);
            handleOptions().onRotate(9, 12);
            handleOptions().onCommit(9);
            handleOptions().onRotateEnd(9);

            expect(edits.map((e) => e.kind)).toEqual(['hold', 'move', 'commit']);
            expect(edits[0]).toMatchObject({ groupIds: [9], raised: [] });
            expect(edits[1]).toMatchObject({ groups: [{ id: 9, rotation: 12 }] });
            expect(edits[2]).toMatchObject({ groups: [{ id: 9, rotation: 12 }], merges: [], released: [9] });
        });

        it('includes the slide toward the mate in the reported move', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 175, y: 50 }, 15),
                ],
                rotationMode: 'free',
            });
            make();

            handleOptions().onRotateStart(11);
            handleOptions().onRotate(11, -5);

            const { position, rotation } = getGroup(state, 11);
            expect(edits.at(-1)).toEqual({
                kind: 'move', groups: [{ id: 11, x: position.x, y: position.y, rotation }],
            });
        });

        it('reports the merges a handle release makes', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 150, y: 50 }),
                ],
                rotationMode: 'free',
            });
            make();

            handleOptions().onRotateStart(11);
            handleOptions().onCommit(11);
            handleOptions().onRotateEnd(11);

            const { merges } = applyMerge.mock.calls[0][1];
            expect(merges).toHaveLength(1);
            expect(edits.map((e) => e.kind)).toEqual(['hold', 'commit']);
            expect(edits[1]).toMatchObject({ merges, released: [11] });
        });

        it('releases a canceled handle rotation without looking for merges', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 150, y: 50 }),
                ],
                rotationMode: 'free',
            });
            make();

            handleOptions().onRotateStart(11);
            handleOptions().onRotate(11, 1);
            handleOptions().onRotateEnd(11);

            expect(edits.map((e) => e.kind)).toEqual(['hold', 'move', 'commit']);
            expect(edits.at(-1)).toMatchObject({ merges: [], released: [11] });
            expect(state.groups).toHaveLength(2);
            expect(applyMerge).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalled();
        });

        it('releases a rotation canceled after an earlier one was committed', () => {
            make();
            handleOptions().onRotateStart(9);
            handleOptions().onCommit(9);
            handleOptions().onRotateEnd(9);

            handleOptions().onRotateStart(9);
            handleOptions().onRotateEnd(9);

            expect(edits.map((e) => e.kind)).toEqual(['hold', 'commit', 'hold', 'commit']);
        });

        it('holds nothing when a rotate start is declined', () => {
            make();

            handleOptions().onRotateStart(4242);

            expect(edits).toEqual([]);
        });
    });

    describe('groups the player cannot grab', () => {
        function mateableState(): GameState {
            const { piece0, piece1 } = makeMatedPiecePair();
            return makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 175, y: 50 }, 15),
                ],
                rotationMode: 'free',
            });
        }

        function endRotationWhenFocusClears(groupId: number): void {
            rotationFocus.setFocus(groupId);
            rotationFocus.onChange((focused) => {
                if (focused === null) handleOptions().onRotateEnd(groupId);
            });
        }

        it('are turned by neither the buttons nor the handle', () => {
            make({ canGrab: () => false });

            buttonsOptions().onRotate(9, 'cw');

            expect(handleOptions().onRotateStart(9)).toBeNull();
            expect(getGroup(state!, 9).rotation).toBe(0);
            expect(edits).toEqual([]);
            expect(save).not.toHaveBeenCalled();
        });

        it('neither attract nor merge with a group that is turned', () => {
            state = mateableState();
            make({ canGrab: (id) => id !== 10 });

            handleOptions().onRotateStart(11);
            handleOptions().onRotate(11, -15);
            handleOptions().onCommit(11);

            expect(getWorldPosition({ x: 50, y: 50 }, 1, getGroup(state, 11)).x).toBeCloseTo(175);
            expect(snapStart).not.toHaveBeenCalled();
            expect(applyMerge).not.toHaveBeenCalled();
            expect(edits.at(-1)).toMatchObject({ kind: 'commit', merges: [] });
        });

        it('do not attract a turned group that has another mate in range', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            piece1.edges[1] = { ...piece1.edges[1], matePieceId: 6, mateEdgeId: 63 };
            const piece6 = makePiece({ id: 6, edges: [
                { id: 60, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
                { id: 61, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } },
                { id: 62, matePieceId: -1, mateEdgeId: -1, path: '', start: { x: 100, y: 100 }, end: { x: 0, y: 100 } },
                { id: 63, matePieceId: 1, mateEdgeId: 14, path: '', start: { x: 0, y: 100 }, end: { x: 0, y: 0 } },
            ] });
            state = makeGameState({
                pieces: [piece0, piece1, piece6],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 175, y: 50 }, 15),
                    makeCenteredGroup(12, 6, { x: 305, y: 50 }),
                ],
                rotationMode: 'free',
            });
            make({ canGrab: (id) => id !== 10 });

            handleOptions().onRotateStart(11);
            handleOptions().onRotate(11, -5);

            expect(snapStart).toHaveBeenCalledWith(11, 1);
            expect(getWorldPosition({ x: 50, y: 50 }, 1, getGroup(state, 11)).x).toBeGreaterThan(175);
        });

        it('stop following the handle without a commit when they are lost', () => {
            const ui = make();
            endRotationWhenFocusClears(9);
            handleOptions().onRotateStart(9);
            handleOptions().onRotate(9, 12);

            ui.dropGroups([9]);

            expect(rotationFocus.focusedGroupId).toBeNull();
            expect(edits.map(({ kind }) => kind)).toEqual(['hold', 'move']);
        });

        it('leave a rotation of another group alone when they are lost', () => {
            const ui = make();
            endRotationWhenFocusClears(9);
            handleOptions().onRotateStart(9);

            ui.dropGroups([4242]);
            expect(rotationFocus.focusedGroupId).toBe(9);
            handleOptions().onRotateEnd(9);

            expect(edits.map(({ kind }) => kind)).toEqual(['hold', 'commit']);
        });

        it('lose the focus when another player takes them, unless they are being turned', () => {
            const ui = make();
            rotationFocus.setFocus(9);
            handleOptions().onRotateStart(9);
            ui.unfocusIdleGroups([9]);
            expect(rotationFocus.focusedGroupId).toBe(9);

            handleOptions().onRotateEnd(9);
            ui.unfocusIdleGroups([4242]);
            expect(rotationFocus.focusedGroupId).toBe(9);
            ui.unfocusIdleGroups([9]);
            expect(rotationFocus.focusedGroupId).toBeNull();
        });
    });
});
