/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import type { GameState, PieceGroup } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import { SelectionManager } from '../interaction/selection-manager.js';
import { RotationFocus, ViewportTransform, setupInteraction } from '../interaction/index.js';
import type { InteractionSetupOptions } from '../interaction/index.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import {
    makeGameState,
    makeCenteredGroup,
    makeMatedPairState,
    makeMatedPiecePair,
    makeRectPiece,
} from '../test-helpers/fixtures.js';
import type { TableEdit } from '../game/table-edit.js';
import { activeSnapTolerances } from './snap-tolerances.js';
import { createTableEdits } from '../interaction/table-edits.js';
import { createGameSession, type GameSession } from './game-session.js';
import { zoomToFitCompletedPuzzle } from './viewport-fit.js';

vi.mock('../interaction/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../interaction/index.js')>();
    return {
        ...actual,
        setupInteraction: vi.fn(actual.setupInteraction),
    };
});

function lastInteractionOptions(): InteractionSetupOptions {
    const last = vi.mocked(setupInteraction).mock.calls.at(-1);
    if (!last) throw new Error('setupInteraction was never called');
    return last[0];
}

function makeState(): GameState {
    const pieces = [
        makeRectPiece({ id: 0, width: 100, height: 100 }),
        makeRectPiece({ id: 1, width: 100, height: 100 }),
    ];
    const groups: PieceGroup[] = [
        makeCenteredGroup(7, 0, { x: 100, y: 100 }),
        makeCenteredGroup(8, 1, { x: 500, y: 500 }),
    ];
    return makeGameState({ pieces, groups });
}

describe('createGameSession', () => {
    let container: HTMLElement;
    let renderer: FakeRenderer;
    let viewportTransform: ViewportTransform;
    let selectionManager: SelectionManager;
    let rotationFocus: RotationFocus;
    let onInstalled: Mock<(state: GameState) => void>;
    let save: Mock<(state: GameState) => void>;
    let cancelPendingSave: Mock<() => void>;
    let applyMerge: Mock<
        (state: GameState, result: MergeResult, droppedGroupIds: readonly number[]) => boolean
    >;
    let onCompleted: Mock<(state: GameState) => void>;
    let applyTransform: Mock<() => void>;
    let onViewportChanged: Mock<() => void>;
    let edits: TableEdit[];

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        renderer = createFakeRenderer();
        viewportTransform = new ViewportTransform();
        selectionManager = new SelectionManager();
        rotationFocus = new RotationFocus();
        onInstalled = vi.fn();
        save = vi.fn();
        cancelPendingSave = vi.fn();
        applyMerge = vi.fn(() => false);
        onCompleted = vi.fn();
        applyTransform = vi.fn();
        onViewportChanged = vi.fn();
        edits = [];
        vi.mocked(setupInteraction).mockClear();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        container.remove();
        vi.restoreAllMocks();
    });

    function make(overrides: Partial<Parameters<typeof createGameSession>[0]> = {}): GameSession {
        const tableEdits = createTableEdits({ getState: () => session.current(), renderer });
        tableEdits.setListener((edit) => edits.push(edit));
        const session = createGameSession({
            container,
            renderer,
            viewportTransform,
            selectionManager,
            rotationFocus,
            onInstalled,
            save,
            cancelPendingSave,
            applyMerge,
            onCompleted,
            applyTransform,
            onViewportChanged,
            tableEdits,
            ...overrides,
        });
        return session;
    }

    it('reports no game before anything is installed', () => {
        const session = make();
        expect(session.current()).toBeUndefined();
        expect(session.hasPlayableGame()).toBe(false);
    });

    it('exposes the installed state', () => {
        const session = make();
        const state = makeState();
        session.install(state);
        expect(session.current()).toBe(state);
        expect(session.hasPlayableGame()).toBe(true);
    });

    it('hands its table edits to the interaction it sets up', () => {
        const tableEdits = createTableEdits({ getState: () => session.current(), renderer });
        const session = make({ tableEdits });
        session.install(makeState());
        expect(lastInteractionOptions().tableEdits).toBe(tableEdits);
    });

    it('keeps hasPlayableGame false until interaction is wired', () => {
        const holder: { session?: GameSession } = {};
        let hasPlayableGameDuringInstall: boolean | undefined;
        let stateDuringInstall: GameState | undefined;

        holder.session = make({
            onInstalled: () => {
                hasPlayableGameDuringInstall = holder.session?.hasPlayableGame();
                stateDuringInstall = holder.session?.current();
            },
        });
        const state = makeState();
        holder.session.install(state);

        expect(hasPlayableGameDuringInstall).toBe(false);
        expect(stateDuringInstall).toBe(state);
        expect(holder.session.hasPlayableGame()).toBe(true);
    });

    it('still reports no game when rendering throws mid-install', () => {
        const session = make();
        renderer.renderState.mockImplementationOnce(() => {
            throw new Error('render boom');
        });

        expect(() => session.install(makeState())).toThrow('render boom');
        expect(session.hasPlayableGame()).toBe(false);
    });

    it('still reports no game when onInstalled throws mid-install', () => {
        const session = make({
            onInstalled: () => {
                throw new Error('presenter boom');
            },
        });

        expect(() => session.install(makeState())).toThrow('presenter boom');
        expect(session.hasPlayableGame()).toBe(false);
    });

    it('wires interaction for an already-completed state too', () => {
        const session = make();
        session.install(makeGameState({ ...makeState(), completed: true }));
        expect(session.hasPlayableGame()).toBe(true);
    });

    it('renders the state and runs onInstalled', () => {
        const session = make();
        const state = makeState();
        session.install(state);
        expect(renderer.renderState).toHaveBeenCalledWith(state);
        expect(onInstalled).toHaveBeenCalledWith(state);
    });

    it('clears selection and rotation focus when a new game replaces an old one', () => {
        const session = make();
        session.install(makeState());
        selectionManager.toolActive = true;
        selectionManager.select(7);
        rotationFocus.setFocus(7);

        session.install(makeState());

        expect(selectionManager.hasSelection).toBe(false);
        expect(rotationFocus.focusedGroupId).toBeNull();
    });

    it('cancels a pending save on every install, after clearing the selection', () => {
        const cancel = vi.fn(() => {
            expect(selectionManager.hasSelection).toBe(false);
        });
        const session = make({ cancelPendingSave: cancel });

        session.install(makeState());
        expect(cancel).toHaveBeenCalledTimes(1);

        selectionManager.toolActive = true;
        selectionManager.select(7);
        session.install(makeState());

        expect(cancel).toHaveBeenCalledTimes(2);
        expect(selectionManager.hasSelection).toBe(false);
    });

    it('tears down the previous interaction before wiring the next', () => {
        const add = vi.spyOn(container, 'addEventListener');
        const remove = vi.spyOn(container, 'removeEventListener');
        const session = make();

        session.install(makeState());
        const wiredByFirst = add.mock.calls.map(([type, listener]) => [type, listener]);
        expect(wiredByFirst.length).toBeGreaterThan(0);
        expect(remove).not.toHaveBeenCalled();

        session.install(makeState());

        const unwired = remove.mock.calls.map(([type, listener]) => [type, listener]);
        expect(unwired).toEqual(wiredByFirst);
    });

    it('reports no game and tears down interaction after uninstall', () => {
        const add = vi.spyOn(container, 'addEventListener');
        const remove = vi.spyOn(container, 'removeEventListener');
        const session = make();
        session.install(makeState());
        const wired = add.mock.calls.map(([type, listener]) => [type, listener]);
        expect(wired.length).toBeGreaterThan(0);

        session.uninstall();

        expect(session.current()).toBeUndefined();
        expect(session.hasPlayableGame()).toBe(false);
        expect(remove.mock.calls.map(([type, listener]) => [type, listener])).toEqual(wired);
    });

    it('is a no-op when nothing is installed', () => {
        const session = make();
        expect(() => session.uninstall()).not.toThrow();
        expect(session.current()).toBeUndefined();
        expect(session.hasPlayableGame()).toBe(false);
    });

    it('pans via applyTransform, which must not persist anything', () => {
        const session = make();
        session.install(makeState());

        lastInteractionOptions().panViewport?.({ x: 12, y: -4 });

        expect(viewportTransform.getState().offset).toEqual({ x: 12, y: -4 });
        expect(applyTransform).toHaveBeenCalledTimes(1);
        expect(onViewportChanged).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('routes zoom/pan settle through onViewportChanged, which does persist', () => {
        const session = make();
        session.install(makeState());

        lastInteractionOptions().onViewportChanged();

        expect(onViewportChanged).toHaveBeenCalledTimes(1);
        expect(applyTransform).not.toHaveBeenCalled();
    });

    describe('the callbacks install wires into the interaction layer', () => {
        const SNAP_OVERSHOOT_PX = 25;

        function makeMergeableState(): GameState {
            const { piece0, piece1 } = makeMatedPiecePair();
            return makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 150 + SNAP_OVERSHOOT_PX, y: 50 }),
                ],
            });
        }

        it('saves the zoomed-to-fit viewport when the drop completes the puzzle', () => {
            const session = make();
            const state = makeMergeableState();
            session.install(state);
            const before = viewportTransform.getState();
            applyMerge.mockReturnValue(true);
            onCompleted.mockImplementation((completedState) => {
                zoomToFitCompletedPuzzle(
                    completedState,
                    completedState.groups[0],
                    { container, renderer, viewportTransform, applyTransform, renderCurrent: vi.fn() },
                    vi.fn(),
                );
            });
            let saved: ReturnType<ViewportTransform['getState']> | undefined;
            save.mockImplementation(() => {
                saved = viewportTransform.getState();
            });

            lastInteractionOptions().onDrop(11);

            expect(renderer.transitionViewport).toHaveBeenCalledTimes(1);
            const [scale, x, y] = renderer.transitionViewport.mock.calls[0];
            expect(saved).toEqual({ scale, offset: { x, y } });
            expect(saved).not.toEqual(before);
        });

        it('hands a merging drop to applyMerge and saves the result', () => {
            const session = make();
            const state = makeMergeableState();
            session.install(state);

            lastInteractionOptions().onDrop(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
            const [mergedState, result, droppedIds] = applyMerge.mock.calls[0];
            expect(mergedState).toBe(state);
            expect(result.merges).toHaveLength(1);
            expect(droppedIds).toEqual([11]);
            expect(save).toHaveBeenCalledWith(state);
            expect(save.mock.invocationCallOrder[0])
                .toBeGreaterThan(applyMerge.mock.invocationCallOrder[0]);
            expect(renderer.bringGroupToFront).not.toHaveBeenCalled();
        });

        it('runs the completion after the drop\'s commit is out and before the save', () => {
            const session = make();
            const state = makeMergeableState();
            session.install(state);
            applyMerge.mockReturnValue(true);
            let editsWhenCompleted = -1;
            onCompleted.mockImplementation(() => {
                editsWhenCompleted = edits.length;
            });

            lastInteractionOptions().onDrop(11);

            expect(onCompleted).toHaveBeenCalledExactlyOnceWith(state);
            expect(editsWhenCompleted).toBe(1);
            expect(save.mock.invocationCallOrder[0])
                .toBeGreaterThan(onCompleted.mock.invocationCallOrder[0]);
        });

        it('keeps what the completion does to the surviving group out of the drop\'s commit', () => {
            const session = make();
            const state = makeMergeableState();
            session.install(state);
            selectionManager.toolActive = true;
            selectionManager.select(10);
            selectionManager.select(11);
            applyMerge.mockReturnValue(true);
            onCompleted.mockImplementation((completedState) => {
                completedState.groups[0].rotation = 45;
            });

            lastInteractionOptions().onDrop(11);

            expect(state.groups[0].rotation).toBe(45);
            expect(edits).toEqual([expect.objectContaining({
                kind: 'commit',
                groups: [expect.objectContaining({ id: 10, rotation: 0 })],
            })]);
        });

        it('does not run the completion for a merge that leaves the puzzle unfinished', () => {
            const session = make();
            session.install(makeMergeableState());

            lastInteractionOptions().onDrop(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
            expect(onCompleted).not.toHaveBeenCalled();
        });

        it('merges on the player\'s active tolerance, not processDrop\'s default', () => {
            const session = make();
            const state = makeMergeableState();
            session.install(state);

            expect(lastInteractionOptions().getSnapTolerances?.().tolerancePx)
                .toBeGreaterThan(SNAP_OVERSHOOT_PX);

            lastInteractionOptions().onDrop(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
        });

        it('merges on the player\'s active rotation tolerance too', () => {
            const { piece0, piece1 } = makeMatedPiecePair();
            const state = makeGameState({
                pieces: [piece0, piece1],
                groups: [
                    makeCenteredGroup(10, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(11, 1, { x: 150, y: 50 }, 15),
                ],
            });
            const session = make();
            session.install(state);

            expect(lastInteractionOptions().getSnapTolerances?.().rotationToleranceDeg)
                .toBeGreaterThan(15);

            lastInteractionOptions().onDrop(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
        });

        it('expands a merging drop to the whole selection', () => {
            const session = make();
            const state = makeMergeableState();
            session.install(state);
            selectionManager.toolActive = true;
            selectionManager.select(10);
            selectionManager.select(11);

            lastInteractionOptions().onDrop(11);

            expect(applyMerge).toHaveBeenCalledTimes(1);
            expect(applyMerge.mock.calls[0][2]).toEqual([11, 10]);
        });

        it('z-reorders the dropped groups when nothing merges', () => {
            const pieces = [
                makeRectPiece({ id: 0, width: 100, height: 100, col: 0 }),
                makeRectPiece({ id: 1, width: 100, height: 100, col: 1 }),
                makeRectPiece({ id: 2, width: 20, height: 20, col: 0 }),
            ];
            const groups: PieceGroup[] = [
                {
                    id: 7,
                    pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
                    position: { x: 0, y: 0 },
                    rotation: 0,
                },
                {
                    id: 8,
                    pieces: new Map([[2, { x: 0, y: 0 }]]),
                    position: { x: 50, y: 40 },
                    rotation: 0,
                },
            ];
            const session = make();
            session.install(makeGameState({ pieces, groups }));
            renderer.bringGroupToFront.mockClear();

            lastInteractionOptions().onDrop(7);

            expect(applyMerge).not.toHaveBeenCalled();
            expect(renderer.bringGroupToFront).toHaveBeenCalledWith(8);
            expect(edits).toEqual([expect.objectContaining({ kind: 'commit', raised: [8], released: [7] })]);
        });

        it('commits a drop with no merge, releasing every dropped group', () => {
            const session = make();
            session.install(makeState());

            lastInteractionOptions().onDrop(8);

            expect(edits).toEqual([{
                kind: 'commit',
                groups: [{ id: 8, x: 450, y: 450, rotation: 0 }],
                merges: [],
                raised: [],
                released: [8],
            }]);
            expect(save).not.toHaveBeenCalled();
        });

        it('commits a merging drop with the merges processDrop reported, then saves', () => {
            const session = make();
            session.install(makeMatedPairState(0, { x: 3, y: 2 }));
            save.mockImplementation(() => {
                expect(edits).toHaveLength(1);
            });

            lastInteractionOptions().onDrop(11);

            expect(edits).toEqual([{
                kind: 'commit', groups: [], merges: [{ from: 11, into: 10 }], raised: [], released: [11],
            }]);
            expect(applyMerge).toHaveBeenCalledOnce();
            expect(save).toHaveBeenCalledOnce();
        });

        it('a multi-select drop lists the surviving selected groups and releases all of them', () => {
            const mated = makeMatedPairState(0, { x: 3, y: 2 });
            const session = make();
            session.install(makeGameState({
                pieces: [...mated.pieces, makeRectPiece({ id: 2 })],
                groups: [...mated.groups, makeCenteredGroup(12, 2, { x: 5000, y: 5000 })],
                rotationMode: 'free',
            }));
            selectionManager.toolActive = true;
            selectionManager.select(11);
            selectionManager.select(12);

            lastInteractionOptions().onDrop(11);

            expect(edits).toEqual([{
                kind: 'commit',
                groups: [{ id: 12, x: 4950, y: 4950, rotation: 0 }],
                merges: [{ from: 11, into: 10 }],
                raised: [],
                released: [11, 12],
            }]);
        });

        it('z-reorders the whole selection when a multi-select drop does not merge', () => {
            const pieces = [
                makeRectPiece({ id: 0, width: 100, height: 100, col: 0 }),
                makeRectPiece({ id: 1, width: 100, height: 100, col: 1 }),
                makeRectPiece({ id: 2, width: 20, height: 20, col: 0 }),
                makeRectPiece({ id: 3, width: 100, height: 100, col: 0 }),
            ];
            const groups: PieceGroup[] = [
                {
                    id: 7,
                    pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
                    position: { x: 0, y: 0 },
                    rotation: 0,
                },
                {
                    id: 8,
                    pieces: new Map([[2, { x: 0, y: 0 }]]),
                    position: { x: 50, y: 40 },
                    rotation: 0,
                },
                {
                    id: 9,
                    pieces: new Map([[3, { x: 0, y: 0 }]]),
                    position: { x: 1000, y: 1000 },
                    rotation: 0,
                },
            ];
            const session = make();
            session.install(makeGameState({ pieces, groups }));
            selectionManager.toolActive = true;
            selectionManager.select(9);
            selectionManager.select(7);
            renderer.bringGroupToFront.mockClear();

            lastInteractionOptions().onDrop(9);

            expect(applyMerge).not.toHaveBeenCalled();
            expect(renderer.bringGroupToFront).toHaveBeenCalledWith(8);
        });

        it('reports the live state\'s snap tolerances to the interaction layer', () => {
            const session = make();
            const state = makeGameState({
                ...makeState(),
                imageSize: { width: 1600, height: 600 },
                gridSize: { cols: 8, rows: 6 },
            });
            session.install(state);

            expect(lastInteractionOptions().getSnapTolerances?.())
                .toEqual(activeSnapTolerances(state));
            expect(lastInteractionOptions().getSnapTolerances?.().tolerancePx)
                .toBeGreaterThan(activeSnapTolerances(makeState()).tolerancePx);
        });

        it('re-renders and saves on a state change', () => {
            const session = make();
            const state = makeState();
            session.install(state);
            renderer.renderState.mockClear();

            lastInteractionOptions().onStateChanged();

            expect(renderer.renderState).toHaveBeenCalledWith(state);
            expect(save).toHaveBeenCalledWith(state);
        });
    });

    it('restores a saved selection and switches the multi-select tool on', () => {
        const session = make();
        session.install(makeState());

        session.restoreSelection([7]);

        expect(selectionManager.toolActive).toBe(true);
        expect(selectionManager.isSelected(7)).toBe(true);
        expect(selectionManager.isSelected(8)).toBe(false);
    });

    it('does nothing for an empty saved selection', () => {
        const session = make();
        session.install(makeState());
        session.restoreSelection([]);
        expect(selectionManager.toolActive).toBe(false);
        expect(console.warn).not.toHaveBeenCalled();
    });

    it('drops saved ids with no matching group and warns', () => {
        const session = make();
        session.install(makeState());

        session.restoreSelection([7, 4242]);

        expect(selectionManager.isSelected(4242)).toBe(false);
        expect(selectionManager.isSelected(7)).toBe(true);
        expect(console.warn).toHaveBeenCalled();
    });

    it('leaves the tool off when no saved id survives', () => {
        const session = make();
        session.install(makeState());
        session.restoreSelection([4242]);
        expect(selectionManager.toolActive).toBe(false);
        expect(selectionManager.hasSelection).toBe(false);
    });

    it('restores nothing when no game is installed', () => {
        const session = make();
        session.restoreSelection([7]);
        expect(selectionManager.toolActive).toBe(false);
        expect(selectionManager.hasSelection).toBe(false);
    });

    it('hands its frame requester on to the interaction', () => {
        const requestFrame = () => () => {};
        const session = make({ requestFrame });
        session.install(makeGameState());

        expect(lastInteractionOptions().requestFrame).toBe(requestFrame);
    });

    describe('groups the player cannot grab', () => {
        it('are neither merged with nor offered for grabbing', () => {
            const canGrab = (id: number) => id !== 10;
            const session = make({ canGrab });
            const { piece0, piece1 } = makeMatedPiecePair();
            const state = makeGameState({
                pieces: [piece0, piece1],
                groups: [makeCenteredGroup(10, 0, { x: 50, y: 50 }), makeCenteredGroup(11, 1, { x: 150, y: 50 })],
            });
            session.install(state);

            lastInteractionOptions().onDrop(11);

            expect(lastInteractionOptions().canGrab).toBe(canGrab);
            expect(applyMerge).not.toHaveBeenCalled();
            expect(state.groups).toHaveLength(2);
            expect(edits).toEqual([expect.objectContaining({ kind: 'commit', merges: [], released: [11] })]);
        });

        it('are not raised from under a dropped group', () => {
            const pieces = [
                makeRectPiece({ id: 0, width: 100, height: 100, col: 0 }),
                makeRectPiece({ id: 1, width: 100, height: 100, col: 1 }),
                makeRectPiece({ id: 2, width: 20, height: 20, col: 0 }),
                makeRectPiece({ id: 3, width: 20, height: 20, col: 0 }),
            ];
            const small = (id: number, pieceId: number, x: number): PieceGroup =>
                ({ id, pieces: new Map([[pieceId, { x: 0, y: 0 }]]), position: { x, y: 40 }, rotation: 0 });
            const large: PieceGroup = {
                id: 7, pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0,
            };
            const session = make({ canGrab: (id) => id !== 8 });
            session.install(makeGameState({ pieces, groups: [large, small(8, 2, 50), small(9, 3, 120)] }));
            renderer.bringGroupToFront.mockClear();

            lastInteractionOptions().onDrop(7);

            expect(renderer.bringGroupToFront.mock.calls).toEqual([[9]]);
            expect(edits).toEqual([expect.objectContaining({ kind: 'commit', raised: [9] })]);
        });

        it('are passed on to the interaction when lost or taken, and to nothing without a game', () => {
            const session = make();
            session.dropGroups([7]);
            session.deselectIdleGroups([7]);

            session.install(makeState());
            selectionManager.toolActive = true;
            selectionManager.selectMany([7, 8]);
            session.dropGroups([7]);
            expect([...selectionManager.selectedGroupIds]).toEqual([8]);
            session.deselectIdleGroups([8]);
            expect([...selectionManager.selectedGroupIds]).toEqual([]);
        });
    });
});
