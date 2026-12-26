/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import type { GameState, PieceGroup } from '../model/types.js';
import { SelectionManager } from '../interaction/selection-manager.js';
import { RotationFocus } from '../interaction/index.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { makeGameState, makeCenteredGroup, makeRectPiece } from '../test-helpers/fixtures.js';
import { reorderGroupsAfterDrop } from '../game/z-order.js';
import { playSnapHaptic } from '../ui/snap-haptic.js';
import { applyMergeResult } from './merge-result.js';

vi.mock('../ui/snap-haptic.js', () => ({ playSnapHaptic: vi.fn() }));

vi.mock('../game/z-order.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../game/z-order.js')>();
    return {
        ...actual,
        reorderGroupsAfterDrop: vi.fn(actual.reorderGroupsAfterDrop),
    };
});

function makeTwoGroupState(): GameState {
    const pieces = [
        makeRectPiece({ id: 0, width: 100, height: 100 }),
        makeRectPiece({ id: 1, width: 100, height: 100 }),
    ];
    const groups: PieceGroup[] = [
        makeCenteredGroup(0, 0, { x: 100, y: 100 }),
        makeCenteredGroup(1, 1, { x: 500, y: 500 }),
    ];
    return makeGameState({ pieces, groups });
}

function makeCompletedState(): GameState {
    const pieces = [
        makeRectPiece({ id: 0, width: 100, height: 100 }),
        makeRectPiece({ id: 1, width: 100, height: 100 }),
    ];
    const group: PieceGroup = {
        id: 0,
        pieces: new Map([
            [0, { x: 0, y: 0 }],
            [1, { x: -100, y: 0 }],
        ]),
        position: { x: 0, y: 0 },
        rotation: 0,
    };
    return makeGameState({ pieces, groups: [group] });
}

describe('applyMergeResult', () => {
    let renderer: FakeRenderer;
    let selectionManager: SelectionManager;
    let rotationFocus: RotationFocus;
    let onCompleted: Mock<(state: GameState) => void>;
    let raiseGroup: Mock<(groupId: number) => void>;
    let umamiTrack: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        renderer = createFakeRenderer();
        selectionManager = new SelectionManager();
        rotationFocus = new RotationFocus();
        onCompleted = vi.fn();
        raiseGroup = vi.fn();
        vi.mocked(reorderGroupsAfterDrop).mockClear();
        vi.mocked(playSnapHaptic).mockClear();
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
    });

    function deps() {
        return {
            renderer,
            selectionManager,
            rotationFocus,
            currentGameAnalytics: () => null,
            isResumedGame: () => false,
            gameStartedAt: () => undefined,
            onCompleted,
            raiseGroup,
        };
    }

    it('plays the snap haptic once per merge', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(playSnapHaptic).toHaveBeenCalledOnce();
    });

    it('prunes absorbed groups from the selection', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];
        const absorbedId = 999;
        selectionManager.toolActive = true;
        selectionManager.select(absorbedId);

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [absorbedId], deps());

        expect(selectionManager.isSelected(absorbedId)).toBe(false);
    });

    it('lets the surviving group inherit selection from an absorbed one', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];
        selectionManager.toolActive = true;
        selectionManager.select(999);

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [999], deps());

        expect(selectionManager.isSelected(survivor.id)).toBe(true);
    });

    it('keeps the surviving group selected when an unselected group was absorbed', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];
        selectionManager.toolActive = true;
        selectionManager.select(survivor.id);

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [999], deps());

        expect([...selectionManager.selectedGroupIds]).toEqual([survivor.id]);
    });

    it('leaves the selection alone when nothing selected was absorbed', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(selectionManager.hasSelection).toBe(false);
    });

    it('retargets rotate-handle focus onto the survivor when its anchor was absorbed', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];
        rotationFocus.setFocus(999);

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [999], deps());

        expect(rotationFocus.focusedGroupId).toBe(survivor.id);
    });

    it('leaves focus alone when the focused group survived', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];
        const otherGroup = state.groups[1];
        rotationFocus.setFocus(otherGroup.id);

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(rotationFocus.focusedGroupId).toBe(otherGroup.id);
    });

    it('re-renders the merged group', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(renderer.renderState).toHaveBeenCalledWith(state);
    });

    it('remaps absorbed ids to the survivor before reordering z-order', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [999, survivor.id], deps());

        expect(vi.mocked(reorderGroupsAfterDrop).mock.calls[0]?.[0]).toEqual([survivor.id]);
    });

    it('raises a smaller group the merged group landed on, through raiseGroup', () => {
        const pieces = [0, 1, 2].map((id) => makeRectPiece({ id, width: 100, height: 100 }));
        const survivor: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        };
        const state = makeGameState({
            pieces,
            groups: [survivor, makeCenteredGroup(2, 2, { x: 100, y: 50 })],
        });

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(raiseGroup.mock.calls).toEqual([[2]]);
        expect(renderer.bringGroupToFront).not.toHaveBeenCalled();
    });

    it('reports and celebrates a completed puzzle', () => {
        const state = makeCompletedState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(umamiTrack).toHaveBeenCalledWith('puzzle-completed', expect.any(Object));
        expect(onCompleted).toHaveBeenCalledWith(state);
    });

    it.each([true, false])('reports resumed=%s from the session', (resumed) => {
        const state = makeCompletedState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], {
            ...deps(),
            isResumedGame: () => resumed,
        });

        expect(umamiTrack).toHaveBeenCalledWith(
            'puzzle-completed',
            expect.objectContaining({ resumed }),
        );
    });

    it('reports the time since the game started', () => {
        const state = makeCompletedState();
        const survivor = state.groups[0];
        const now = vi.spyOn(Date, 'now').mockReturnValue(91_000);

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], {
            ...deps(),
            gameStartedAt: () => 1_000,
        });
        now.mockRestore();

        expect(umamiTrack).toHaveBeenCalledWith(
            'puzzle-completed',
            expect.objectContaining({ elapsedMs: 90_000 }),
        );
    });

    it('reports the completion before handing off to the celebration', () => {
        const state = makeCompletedState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(umamiTrack.mock.invocationCallOrder[0])
            .toBeLessThan(onCompleted.mock.invocationCallOrder[0]);
    });

    it('does not report completion for an unfinished puzzle', () => {
        const state = makeTwoGroupState();
        const survivor = state.groups[0];

        applyMergeResult(state, { group: survivor, mergeCount: 1, merges: [] }, [survivor.id], deps());

        expect(umamiTrack).not.toHaveBeenCalled();
        expect(onCompleted).not.toHaveBeenCalled();
    });
});
