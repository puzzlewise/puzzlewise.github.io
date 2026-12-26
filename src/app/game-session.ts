import type { GameState } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import { processDrop } from '../game/index.js';
import { reorderGroupsAfterDrop } from '../game/z-order.js';
import { setupInteraction } from '../interaction/index.js';
import type { RotationFocus, ViewportTransform } from '../interaction/index.js';
import type { SelectionManager } from '../interaction/selection-manager.js';
import type { Renderer } from '../renderer/index.js';
import { diagnostics } from '../diagnostics.js';
import { activeSnapTolerances } from './snap-tolerances.js';
import type { TableEdits } from '../interaction/table-edits.js';

export interface GameSession {
    current(): GameState | undefined;
    hasPlayableGame(): boolean;
    install(state: GameState): void;
    uninstall(): void;
    restoreSelection(saved: readonly number[]): void;
}

export function createGameSession(deps: {
    container: HTMLElement;
    renderer: Renderer;
    viewportTransform: ViewportTransform;
    selectionManager: SelectionManager;
    rotationFocus: RotationFocus;
    onInstalled: (state: GameState) => void;
    save: (state: GameState) => void;
    cancelPendingSave: () => void;
    applyMerge: (
        state: GameState,
        result: MergeResult,
        droppedGroupIds: readonly number[],
    ) => boolean;
    onCompleted: (state: GameState) => void;
    onViewportChanged: () => void;
    applyTransform: () => void;
    tableEdits: TableEdits;
}): GameSession {
    const {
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
        onViewportChanged,
        applyTransform,
        tableEdits,
    } = deps;

    let installed: GameState | undefined;
    let teardown: (() => void) | null = null;

    return {
        current(): GameState | undefined {
            return installed;
        },

        hasPlayableGame(): boolean {
            return teardown !== null;
        },

        uninstall(): void {
            if (teardown) {
                teardown();
                teardown = null;
            }
            installed = undefined;
        },

        install(state: GameState): void {
            selectionManager.clearAll();
            rotationFocus.clearFocus();
            cancelPendingSave();

            if (teardown) {
                teardown();
                teardown = null;
            }

            installed = state;
            renderer.renderState(state);
            onInstalled(state);

            const liveState = (): GameState => installed ?? state;

            teardown = setupInteraction({
                container,
                renderer,
                viewportTransform,
                getState: liveState,
                onStateChanged: () => {
                    const current = liveState();
                    renderer.renderState(current);
                    save(current);
                },
                onDrop: (groupId: number) => {
                    const current = liveState();
                    const { tolerancePx, rotationToleranceDeg } = activeSnapTolerances(current);

                    const droppedGroupIds = [...selectionManager.expandToSelectionIfActive(groupId)];

                    let merged = false;
                    let completed = false;
                    tableEdits.commit(droppedGroupIds, () => {
                        const result = processDrop(groupId, current, tolerancePx, rotationToleranceDeg);
                        if (result) {
                            merged = true;
                            completed = applyMerge(current, result, droppedGroupIds);
                            return result.merges;
                        }
                        reorderGroupsAfterDrop(droppedGroupIds, current, (id) => tableEdits.raise(id));
                        return [];
                    });
                    if (completed) onCompleted(current);
                    if (merged) save(current);
                },
                getSnapTolerances: () => activeSnapTolerances(liveState()),
                onViewportChanged,
                screenDeltaToWorld: (delta) => viewportTransform.screenDeltaToWorld(delta),
                panViewport: (screenDelta) => {
                    viewportTransform.pan(screenDelta);
                    applyTransform();
                },
                selectionManager,
                rotationFocus,
                tableEdits,
            });
        },

        restoreSelection(savedSelection: readonly number[]): void {
            const state = installed;
            if (!state || savedSelection.length === 0) return;

            const validIds = new Set(state.groups.map((g) => g.id));
            const toSelect = savedSelection.filter((id) => validIds.has(id));

            if (toSelect.length < savedSelection.length) {
                const dropped = savedSelection.filter((id) => !validIds.has(id));
                diagnostics.warn(
                    'restoreSelection: dropped saved selection id(s) with no matching group',
                    { dropped, liveGroupCount: validIds.size },
                );
            }

            if (toSelect.length === 0) return;

            selectionManager.toolActive = true;
            for (const id of toSelect) {
                selectionManager.select(id);
            }
        },
    };
}
