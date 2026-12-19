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
        onCompleted: (state: GameState) => void;
    },
): void {
    const {
        renderer, selectionManager, rotationFocus,
        currentGameAnalytics, isResumedGame, gameStartedAt, onCompleted,
    } = deps;

    const validIds = new Set(state.groups.map(g => g.id));
    const hadSelectedAbsorbed = [...selectionManager.selectedGroupIds]
        .some(id => !validIds.has(id));
    selectionManager.pruneStale(validIds);
    if (hadSelectedAbsorbed) {
        selectionManager.select(result.group.id);
    }

    const focused = rotationFocus.focusedGroupId;
    if (focused !== null && !validIds.has(focused)) {
        rotationFocus.setFocus(result.group.id);
    }

    playSnapHaptic();

    renderer.renderState(state);
    for (const selectedId of selectionManager.selectedGroupIds) {
        renderer.setGroupSelected(selectedId, true);
    }

    const remapped = droppedGroupIds.map(id =>
        state.groups.some(g => g.id === id) ? id : result.group.id,
    );
    const unique = [...new Set(remapped)];
    reorderGroupsAfterDrop(unique, state, (gId) => renderer.bringGroupToFront(gId));

    if (checkAndMarkWin(state)) {
        track(
            'puzzle-completed',
            buildPuzzleCompletedData(
                state,
                currentGameAnalytics(),
                isResumedGame(),
                elapsedMsSince(gameStartedAt(), Date.now()),
            ),
        );
        onCompleted(state);
    }
}
