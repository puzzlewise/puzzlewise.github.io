import type { GameState } from '../model/types.js';
import { createDebouncedSave, saveNewPuzzle } from '../persistence/index.js';
import { showToast } from '../ui/index.js';
import { track } from '../analytics/index.js';
import { traceSetVersionOf } from './trace-set-version.js';
import { diagnostics } from '../diagnostics.js';
import type { SelectionManager } from '../interaction/selection-manager.js';
import type { ViewportTransform } from '../interaction/index.js';

export const SAVE_FAILED_TOAST =
    "This puzzle is too large to save — your progress won't be kept across reloads.";
export const SAVE_FAILED_TOAST_DEDUP_MS = 10_000;

export interface SaveCoordinator {
    autoSave(state: GameState): void;
    persistNewPuzzle(state: GameState): boolean;
    flush(): void;
    cancel(): void;
}

export function createSaveCoordinator(deps: {
    selectionManager: SelectionManager;
    viewportTransform: ViewportTransform;
    now?: () => number;
    paused?: () => boolean;
}): SaveCoordinator {
    const { selectionManager, viewportTransform, now = Date.now, paused = () => false } = deps;

    let lastSaveFailedToastAt = -Infinity;
    function notifySaveFailed(op: 'progress' | 'new-puzzle', state: GameState): void {
        track('save-failed', {
            op,
            cutStyle: state.cutStyle ?? 'classic',
            pieceCount: state.pieces.length,
            traceSetVersion: traceSetVersionOf(state),
        });
        const at = now();
        if (at - lastSaveFailedToastAt < SAVE_FAILED_TOAST_DEDUP_MS) {
            diagnostics.warn(`Save failed (${op}) within the toast-dedup window; toast suppressed.`);
            return;
        }
        lastSaveFailedToastAt = at;
        showToast(SAVE_FAILED_TOAST);
    }

    const debouncedSave = createDebouncedSave({
        onSaveFailed: (state) => notifySaveFailed('progress', state),
        onSaveSkipped: (state) =>
            track('progress-save-skipped', {
                cutStyle: state.cutStyle ?? 'classic',
                pieceCount: state.pieces.length,
                traceSetVersion: traceSetVersionOf(state),
            }),
    });

    window.addEventListener('pagehide', () => debouncedSave.flush());
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') debouncedSave.flush();
    });

    return {
        autoSave(state: GameState): void {
            if (paused()) return;
            debouncedSave.save(state, selectionManager.selectedGroupIds, viewportTransform.getState());
        },

        persistNewPuzzle(state: GameState): boolean {
            if (paused()) return false;
            const result = saveNewPuzzle(
                state,
                selectionManager.selectedGroupIds,
                viewportTransform.getState(),
            );
            if (result === 'failed') {
                notifySaveFailed('new-puzzle', state);
                return false;
            }
            if (result === 'ok-compressed') {
                track('save-compressed', {
                    cutStyle: state.cutStyle ?? 'classic',
                    pieceCount: state.pieces.length,
                    traceSetVersion: traceSetVersionOf(state),
                });
            }
            return true;
        },

        flush(): void {
            debouncedSave.flush();
        },

        cancel(): void {
            if (paused()) return;
            debouncedSave.cancel();
        },
    };
}
