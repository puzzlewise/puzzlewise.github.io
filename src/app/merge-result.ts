import type { GameState } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import { checkAndMarkWin } from '../game/index.js';
import { reorderGroupsAfterDrop } from '../game/z-order.js';
import { track } from '../analytics/index.js';
import { playSnapHaptic } from '../ui/snap-haptic.js';
import type { NewGameData } from '../analytics/index.js';
import { buildPuzzleCompletedData } from './completed-payload.js';
import { elapsedMsSince } from './game-clock.js';
import type { Renderer } from '../renderer/index.js';
import type { SelectionManager } from '../interaction/selection-manager.js';
import type { RotationFocus } from '../interaction/index.js';

export function applyMergeResult(
    state: GameState,
    result: MergeResult,
    droppedGroupIds: readonly number[],
    deps: {
        renderer: Renderer;
        selectionManager: SelectionManager;
        rotationFocus: RotationFocus;
        currentGameAnalytics: () => Partial<NewGameData> | null;
        isResumedGame: () => boolean;
        gameStartedAt: () => number | undefined;
        raiseGroup: (groupId: number) => void;
        inRoom: () => boolean;
    },
): boolean {
    const {
        renderer, selectionManager, rotationFocus,
        currentGameAnalytics, isResumedGame, gameStartedAt, raiseGroup, inRoom,
    } = deps;

    followAbsorbedGroups(state, () => result.group.id, { selectionManager, rotationFocus });

    playSnapHaptic();

    renderer.renderState(state);

    const remapped = droppedGroupIds.map(id =>
        state.groups.some(g => g.id === id) ? id : result.group.id,
    );
    const unique = [...new Set(remapped)];
    reorderGroupsAfterDrop(unique, state, raiseGroup);

    if (!checkAndMarkWin(state)) return false;
    if (inRoom()) return true;

    track(
        'puzzle-completed',
        buildPuzzleCompletedData(
            state,
            currentGameAnalytics(),
            isResumedGame(),
            elapsedMsSince(gameStartedAt(), Date.now()),
        ),
    );
    return true;
}

export function followAbsorbedGroups(
    state: GameState,
    survivorOf: (absorbedGroupId: number) => number | undefined,
    { selectionManager, rotationFocus }: {
        selectionManager: SelectionManager;
        rotationFocus: RotationFocus;
    },
): void {
    const validIds = new Set(state.groups.map(g => g.id));
    const absorbed = [...selectionManager.selectedGroupIds].filter(id => !validIds.has(id));
    selectionManager.pruneStale(validIds);
    for (const id of absorbed) {
        const survivor = survivorOf(id);
        if (survivor !== undefined) selectionManager.select(survivor);
    }

    const focused = rotationFocus.focusedGroupId;
    if (focused === null || validIds.has(focused)) return;
    const survivor = survivorOf(focused);
    if (survivor === undefined) rotationFocus.clearFocus();
    else rotationFocus.setFocus(survivor);
}
