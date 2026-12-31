import type { GameState, Point } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import type { Renderer } from '../renderer/index.js';
import type { ViewportTransform, RotationFocus } from '../interaction/index.js';
import { createRotateButtons, createRotateHandle } from '../ui/index.js';
import { createFrameCoalescer, type RequestFrame } from '../interaction/frame-coalescer.js';
import { SnapProximityPositionController } from '../interaction/snap-proximity-position-controller.js';
import { rotateGroup } from '../game/rotate-group.js';
import { pickManualRotationPivot } from '../game/rotation-pivot.js';
import { getGroupLocalBounds, getGroupVisualBounds, processDrop } from '../game/index.js';
import { localToWorld } from '../model/helpers.js';
import { activeSnapTolerances } from './snap-tolerances.js';
import type { TableEdits } from '../interaction/table-edits.js';

export interface RotationUi {
    syncVisibility: (state: GameState | undefined) => void;
    dropGroups: (groupIds: readonly number[]) => void;
    unfocusIdleGroups: (groupIds: readonly number[]) => void;
}

export function createRotationUi(deps: {
    container: HTMLElement;
    renderer: Renderer;
    viewportTransform: ViewportTransform;
    rotationFocus: RotationFocus;
    getState: () => GameState | undefined;
    save: (state: GameState) => void;
    applyMerge: (
        state: GameState,
        result: MergeResult,
        droppedGroupIds: readonly number[],
    ) => boolean;
    onCompleted: (state: GameState) => void;
    tableEdits: TableEdits;
    canGrab?: (groupId: number) => boolean;
    requestFrame?: RequestFrame;
}): RotationUi {
    const {
        container,
        renderer,
        viewportTransform,
        rotationFocus,
        getState,
        save,
        applyMerge,
        onCompleted,
        tableEdits,
        canGrab = () => true,
        requestFrame,
    } = deps;

    function getFocusedGroupScreenBounds(
        groupId: number,
    ): { left: number; right: number; top: number; bottom: number } | null {
        const state = getState();
        if (!state) return null;
        const group = state.groupsById.get(groupId);
        if (!group) return null;
        const local = getGroupVisualBounds(group, state.piecesById);
        const worldLeft = group.position.x + local.minX;
        const worldTop = group.position.y + local.minY;
        const worldRight = worldLeft + local.width;
        const worldBottom = worldTop + local.height;
        const tl = viewportTransform.worldToScreen({ x: worldLeft, y: worldTop });
        const br = viewportTransform.worldToScreen({ x: worldRight, y: worldBottom });
        return { left: tl.x, top: tl.y, right: br.x, bottom: br.y };
    }

    const rotateButtons = createRotateButtons({
        container,
        rotationFocus,
        onRotate: (groupId, direction) => {
            const state = getState();
            if (!state) return;
            const group = state.groupsById.get(groupId);
            if (!group || !canGrab(groupId)) return;

            const deltaDeg = direction === 'cw' ? 90 : -90;
            tableEdits.commit([groupId], () => {
                rotateGroup(group, state.piecesById, deltaDeg);
                return [];
            });

            renderer.renderState(state);
            save(state);
        },
        getFocusedGroupScreenBounds,
    });

    const snapPosition = new SnapProximityPositionController({
        getState,
        getTolerances: activeSnapTolerances,
        canSnapTo: canGrab,
    });

    let manualPivot: { groupId: number; pivotLocal: Point } | null = null;
    let uncommittedHold = false;

    const handleRender = createFrameCoalescer(() => {
        const state = getState();
        if (!state) return;
        renderer.renderState(state);
    }, requestFrame);

    const rotateHandle = createRotateHandle({
        container,
        rotationFocus,
        onRotateStart: (groupId) => {
            const state = getState();
            if (!state) return null;
            const group = state.groupsById.get(groupId);
            if (!group || !canGrab(groupId)) return null;
            const picked = pickManualRotationPivot(
                state, group, activeSnapTolerances(state).tolerancePx, canGrab,
            );
            if (picked) snapPosition.start(groupId, picked.pieceId);
            let pivotLocal = picked?.pivotLocal ?? null;
            if (!pivotLocal) {
                const bounds = getGroupLocalBounds(group, state.piecesById);
                pivotLocal = {
                    x: bounds.minX + bounds.width / 2,
                    y: bounds.minY + bounds.height / 2,
                };
            }
            manualPivot = { groupId, pivotLocal };
            uncommittedHold = true;
            tableEdits.hold([groupId], { raise: false });
            return localToWorld(pivotLocal, group);
        },
        onRotate: (groupId, deltaDegrees) => {
            const state = getState();
            if (!state) return;
            const group = state.groupsById.get(groupId);
            if (!group) return;
            tableEdits.move([groupId], () => {
                rotateGroup(
                    group, state.piecesById, deltaDegrees,
                    manualPivot?.groupId === groupId ? manualPivot.pivotLocal : undefined,
                );
                snapPosition.onGroupRotated();
            });
            handleRender.schedule();
        },
        onCommit: (groupId) => {
            uncommittedHold = false;
            handleRender.flush();
            const state = getState();
            if (!state) return;

            const { tolerancePx, rotationToleranceDeg } = activeSnapTolerances(state);

            let completed = false;
            tableEdits.commit([groupId], () => {
                const result = processDrop(groupId, state, tolerancePx, rotationToleranceDeg, canGrab);
                if (!result) return [];
                completed = applyMerge(state, result, [result.group.id]);
                return result.merges;
            });
            if (completed) onCompleted(state);
            save(state);
        },
        onRotateEnd: (groupId) => {
            handleRender.flush();
            manualPivot = null;
            snapPosition.stop();
            if (uncommittedHold) {
                uncommittedHold = false;
                tableEdits.commit([groupId]);
            }
        },
        getFocusedGroupScreenBounds,
        getGroupRotationDegrees: (groupId) => getState()?.groupsById.get(groupId)?.rotation ?? null,
        screenToWorld: (clientX, clientY) => viewportTransform.screenToWorld({ x: clientX, y: clientY }),
    });

    function syncVisibility(state: GameState | undefined): void {
        if (state?.rotationMode === 'quarter-turn') {
            rotateButtons.show();
            rotateHandle.hide();
        } else if (state?.rotationMode === 'free') {
            rotateButtons.hide();
            rotateHandle.show();
        } else {
            rotateButtons.hide();
            rotateHandle.hide();
        }
    }

    function dropGroups(groupIds: readonly number[]): void {
        if (manualPivot && groupIds.includes(manualPivot.groupId)) uncommittedHold = false;
        clearFocusOn(groupIds);
    }

    function unfocusIdleGroups(groupIds: readonly number[]): void {
        if (!manualPivot) clearFocusOn(groupIds);
    }

    function clearFocusOn(groupIds: readonly number[]): void {
        const focused = rotationFocus.focusedGroupId;
        if (focused !== null && groupIds.includes(focused)) rotationFocus.clearFocus();
    }

    return { syncVisibility, dropGroups, unfocusIdleGroups };
}
