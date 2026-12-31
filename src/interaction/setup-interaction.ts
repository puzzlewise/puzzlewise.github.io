import type { GameState, Point } from '../model/types.js';
import { getGroupForPiece, moveGroup, tryGetGroup } from '../model/helpers.js';
import type { Renderer } from '../renderer/types.js';
import { isOnPuzzleTable } from '../renderer/puzzle-table.js';
import { DragController } from './drag-controller.js';
import type { ScreenDeltaToWorld } from './drag-controller.js';
import { ViewportController } from './viewport-controller.js';
import type { ViewportTransform } from './viewport-transform.js';
import { AutoPanController } from './auto-pan.js';
import { PointerRouter } from './pointer-router.js';
import type { ClassifyTarget } from './pointer-router.js';
import { probeNearbyPieceId } from './hit-probe.js';
import type { SelectionManager } from './selection-manager.js';
import type { RotationFocus } from './rotation-focus.js';
import { MarqueeController, groupScreenRect } from './marquee-controller.js';
import type { ScreenRect } from './marquee-controller.js';
import { loadOffsetDragPreference, loadMarqueeContainPreference } from '../ui/index.js';
import { SnapProximityRotationController } from './snap-proximity-rotation-controller.js';
import { createFrameCoalescer, type RequestFrame } from './frame-coalescer.js';
import { readGroupTransforms } from '../game/table-edit.js';
import type { SnapTolerances } from '../game/snap-proximity-context.js';
import { createTableEdits, type TableEdits } from './table-edits.js';

export interface InteractionSetupOptions {
    container: HTMLElement;
    renderer: Renderer;
    viewportTransform: ViewportTransform;
    getState: () => GameState;
    onStateChanged: () => void;
    onDrop: (groupId: number) => void;
    onViewportChanged: () => void;
    screenDeltaToWorld?: ScreenDeltaToWorld;
    panViewport?: (screenDelta: Point) => void;
    selectionManager?: SelectionManager;
    rotationFocus?: RotationFocus;
    getSnapTolerances?: () => SnapTolerances;
    tableEdits?: TableEdits;
    canGrab?: (groupId: number) => boolean;
    requestFrame?: RequestFrame;
}

export interface Interaction {
    (): void;
    dropGroups(groupIds: readonly number[]): void;
    deselectIdleGroups(groupIds: readonly number[]): void;
}

const OFFSET_DRAG_SCREEN_PX = 50;

export function setupInteraction(options: InteractionSetupOptions): Interaction {
    const {
        container, renderer, viewportTransform, getState, onStateChanged,
        onDrop, onViewportChanged, screenDeltaToWorld, panViewport, selectionManager,
        rotationFocus, getSnapTolerances,
        tableEdits = createTableEdits({ getState, renderer }),
        canGrab = () => true,
        requestFrame,
    } = options;

    const deltaToWorld = screenDeltaToWorld ?? ((d: Point) => d);

    const dragRender = createFrameCoalescer(onStateChanged, requestFrame);
    const renderNow = (): void => {
        dragRender.cancel();
        onStateChanged();
    };

    const expandToSelection = (groupId: number): readonly number[] =>
        selectionManager?.expandToSelectionIfActive(groupId) ?? [groupId];

    const viewportController = new ViewportController(viewportTransform, onViewportChanged);

    const snapRotation = getSnapTolerances
        ? new SnapProximityRotationController({ getState, getTolerances: getSnapTolerances, canSnapTo: canGrab })
        : null;

    let dragStarts = new Map<number, Point>();

    const moveSelection = (groupId: number, delta: Point): void => {
        const ids = expandToSelection(groupId);
        tableEdits.move(ids, () => {
            for (const id of ids) {
                const group = tryGetGroup(getState(), id);
                if (group) moveGroup(group, delta);
            }
            snapRotation?.onGroupMoved();
        });
    };

    const autoPan = panViewport
        ? new AutoPanController({
            panViewport,
            moveGroup: moveSelection,
            screenDeltaToWorld: deltaToWorld,
            requestRender: renderNow,
            getViewportSize: () => ({
                width: window.visualViewport?.width ?? window.innerWidth,
                height: window.visualViewport?.height ?? window.innerHeight,
            }),
        }, requestFrame)
        : null;

    const dragController = new DragController(
        {
            getGroupForPiece: (pieceId) => getGroupForPiece(getState(), pieceId),
            getGroupById: (id) => tryGetGroup(getState(), id),
        },
        {
            moveGroup: moveSelection,
            bringToFront(groupId) {
                const ids = expandToSelection(groupId);
                dragStarts = new Map(readGroupTransforms(getState(), ids).map(({ id, x, y }) => [id, { x, y }]));
                tableEdits.hold(ids, { raise: true });
                for (const id of ids) renderer.setGroupDragging(id, true);
            },
            requestRender: () => dragRender.schedule(),
        },
        undefined,
        screenDeltaToWorld,
    );

    const marquee = selectionManager
        ? new MarqueeController({
            container,
            selectionManager,
            isContainMode: () => loadMarqueeContainPreference(),
            getGroupScreenRects: () => {
                const state = getState();
                const rects: Array<{ id: number; rect: ScreenRect }> = [];
                for (const group of state.groups) {
                    if (!canGrab(group.id)) continue;
                    const rect = groupScreenRect(
                        group,
                        state.piecesById,
                        (p) => viewportTransform.worldToScreen(p),
                    );
                    if (rect) rects.push({ id: group.id, rect });
                }
                return rects;
            },
            onSelectionCommitted: renderNow,
        })
        : null;

    let backgroundMode: 'pan' | 'marquee' = 'pan';

    function applyOffsetDragIfSingleGroup(groupId: number): void {
        const group = tryGetGroup(getState(), groupId);
        if (!group) return;
        if (expandToSelection(groupId).length > 1) return;
        if (!loadOffsetDragPreference()) return;
        const offset = deltaToWorld({ x: 0, y: -OFFSET_DRAG_SCREEN_PX });
        tableEdits.move([groupId], () => moveGroup(group, offset));
        renderNow();
    }

    const probeHitTest = (p: Point): number | null => renderer.pieceIdAtPoint(p);

    const classifyTarget: ClassifyTarget = (target, point) => {
        const isTable = target === container || isOnPuzzleTable(target);
        if (!isTable) return { kind: 'ignore' };
        if (!point) return { kind: 'background' };

        const pieceId = renderer.pieceIdAtPoint(point) ?? probeNearbyPieceId(point, probeHitTest);
        return pieceId === null ? { kind: 'background' } : { kind: 'piece', pieceId };
    };

    const router = new PointerRouter({
        container,
        classifyTarget,

        onPieceTap: (pieceId, _evt) => {
            const group = getGroupForPiece(getState(), pieceId);
            if (!canGrab(group.id)) return;
            rotationFocus?.setFocus(group.id);
            if (!selectionManager?.toolActive) return;
            selectionManager.toggle(group.id);
            renderer.setGroupSelected(group.id, selectionManager.isSelected(group.id));
            renderNow();
        },

        onPieceDrag: {
            start: (pieceId, evt) => {
                rotationFocus?.clearFocus();
                const { id: pressedId } = getGroupForPiece(getState(), pieceId);
                if (!canGrab(pressedId)) return;
                for (const id of expandToSelection(pressedId)) {
                    if (!canGrab(id)) selectionManager?.deselect(id);
                }
                dragController.handlePointerDown(pieceId, evt);
                const drag = dragController.getActiveDrag();
                if (!drag) return;
                applyOffsetDragIfSingleGroup(drag.groupId);
                autoPan?.start(drag.groupId);
                autoPan?.updatePointer({ x: evt.clientX, y: evt.clientY });
                if (expandToSelection(drag.groupId).length === 1) {
                    snapRotation?.start(drag.groupId);
                }
            },
            move: (evt) => {
                dragController.handlePointerMove(evt);
                autoPan?.updatePointer({ x: evt.clientX, y: evt.clientY });
            },
            end: (evt) => {
                const drag = dragController.getActiveDrag();
                if (!drag) return;
                const groupId = drag.groupId;
                dragController.handlePointerUp(evt);
                autoPan?.stop();
                dragRender.flush();
                stopShowingDrag([...dragStarts.keys()]);
                snapRotation?.stop();
                onDrop(groupId);
            },
            cancel: () => {
                const drag = dragController.getActiveDrag();
                if (!drag) return;
                const groupId = drag.groupId;
                snapRotation?.stop();
                dragController.cancel();
                tableEdits.commit(expandToSelection(groupId));
                autoPan?.stop();
                dragRender.flush();
                stopShowingDrag([...dragStarts.keys()]);
            },
        },

        onBackgroundPan: {
            start: (evt) => {
                rotationFocus?.clearFocus();
                const wantMarquee =
                    !!marquee && !!selectionManager &&
                    (selectionManager.marqueeActive || evt.shiftKey);
                if (wantMarquee) {
                    backgroundMode = 'marquee';
                    if (!selectionManager.toolActive) {
                        selectionManager.toolActive = true;
                    }
                    marquee.start(evt);
                } else {
                    backgroundMode = 'pan';
                    viewportController.handlePanStart(evt);
                }
            },
            move: (evt) => {
                if (backgroundMode === 'marquee') marquee?.move(evt);
                else viewportController.handlePanMove(evt);
            },
            end: (evt) => {
                if (backgroundMode === 'marquee') marquee?.end(evt);
                else viewportController.handlePanEnd();
            },
            cancel: () => {
                if (backgroundMode === 'marquee') marquee?.cancel();
                else viewportController.handlePanEnd();
            },
        },

        onPinch: {
            start: (a, b) => {
                rotationFocus?.clearFocus();
                viewportController.handlePinchStart(a, b);
            },
            move: (a, b) => viewportController.handlePinchMove(a, b),
            end: () => viewportController.handlePinchEnd(),
        },

        onWheelZoom: (evt) => {
            rotationFocus?.clearFocus();
            viewportController.handleWheel(evt);
        },

        onBackgroundTap: () => {
            rotationFocus?.clearFocus();
        },
    });

    function draggedGroups(): readonly number[] {
        const drag = dragController.getActiveDrag();
        return drag ? expandToSelection(drag.groupId) : [];
    }

    function dropGroups(groupIds: readonly number[]): void {
        const drag = dragController.getActiveDrag();
        const dragged = draggedGroups();
        stopShowingDrag(groupIds);
        for (const id of groupIds) selectionManager?.deselect(id);
        if (!drag || !groupIds.includes(drag.groupId)) return;

        const next = dragged.find((id) => !groupIds.includes(id) && dragStarts.has(id));
        if (next === undefined) {
            dragController.abandon();
            stopShowingDrag([...dragStarts.keys()]);
            autoPan?.stop();
            snapRotation?.stop();
            return;
        }
        dragController.handOver(next, dragStarts.get(next)!);
        autoPan?.start(next);
    }

    function stopShowingDrag(groupIds: readonly number[]): void {
        for (const id of groupIds) {
            if (dragStarts.delete(id)) renderer.setGroupDragging(id, false);
        }
    }

    function deselectIdleGroups(groupIds: readonly number[]): void {
        const dragged = draggedGroups();
        for (const id of groupIds) {
            if (!dragged.includes(id)) selectionManager?.deselect(id);
        }
    }

    function tearDown(): void {
        autoPan?.stop();
        dragRender.cancel();
        router.destroy();
    }

    return Object.assign(tearDown, { dropGroups, deselectIdleGroups });
}
