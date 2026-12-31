/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupInteraction } from './setup-interaction.js';
import { ViewportTransform } from './viewport-transform.js';
import { SelectionManager } from './selection-manager.js';
import { RotationFocus } from './rotation-focus.js';
import type { Renderer } from '../renderer/types.js';
import type { GameState, PieceGroup } from '../model/types.js';
import { removeGroup } from '../model/helpers.js';
import { createTableEdits } from './table-edits.js';
import { readGroupTransforms, type TableEdit } from '../game/table-edit.js';
import { makeCenteredGroup, makeGameState, makeMatedPiecePair, makeRectPiece } from '../test-helpers/fixtures.js';
import { ROTATION_COMPLETE_AT_FRACTION as F } from '../game/snap-proximity-rotation.js';
import { loadOffsetDragPreference } from '../ui/offset-drag.js';
import { markPuzzleTable } from '../renderer/puzzle-table.js';

vi.mock('../ui/offset-drag.js', () => ({
    loadOffsetDragPreference: vi.fn(() => false),
}));

beforeEach(() => {
    globalThis.requestAnimationFrame = vi.fn(() => 1);
    globalThis.cancelAnimationFrame = vi.fn();
});

interface FakeContainer {
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
    setPointerCapture: ReturnType<typeof vi.fn>;
    hasPointerCapture: ReturnType<typeof vi.fn>;
    releasePointerCapture: ReturnType<typeof vi.fn>;
    appendChild: ReturnType<typeof vi.fn>;
    fire(type: string, event: PointerEvent | WheelEvent): void;
}

function createFakeContainer(): FakeContainer {
    const listeners: Record<string, Array<(e: Event) => void>> = {};
    const captured = new Set<number>();

    return {
        addEventListener: vi.fn((type: string, cb: (e: Event) => void) => {
            (listeners[type] ??= []).push(cb);
        }),
        removeEventListener: vi.fn((type: string, cb: (e: Event) => void) => {
            const arr = listeners[type] ?? [];
            const idx = arr.indexOf(cb);
            if (idx >= 0) arr.splice(idx, 1);
        }),
        setPointerCapture: vi.fn((id: number) => { captured.add(id); }),
        hasPointerCapture: vi.fn((id: number) => captured.has(id)),
        releasePointerCapture: vi.fn((id: number) => { captured.delete(id); }),
        appendChild: vi.fn(),
        fire(type, event) {
            for (const cb of listeners[type] ?? []) cb(event);
        },
    };
}

function createFakeRenderer(pieceAt: (point: { x: number; y: number }) => number | null = () => null): Renderer {
    return {
        init: vi.fn(),
        renderState: vi.fn(),
        bringGroupToFront: vi.fn(),
        groupOrder: vi.fn(() => []),
        setGroupOrder: vi.fn(),
        setViewportTransform: vi.fn(),
        transitionViewport: vi.fn(() => Promise.resolve()),
        animateGroupRotation: vi.fn(() => Promise.resolve()),
        setGroupDragging: vi.fn(),
        setGroupSelected: vi.fn(),
        setGroupHeld: vi.fn(),
        setAppearance: vi.fn(),
        pieceIdAtPoint: vi.fn(pieceAt),
        photoSettled: vi.fn(() => new Promise<'loaded' | 'failed'>(() => {})),
        prefetchPhoto: vi.fn(),
        destroy: vi.fn(),
    };
}

function fakePointerEvent(
    overrides: Partial<{
        clientX: number;
        clientY: number;
        pointerId: number;
        pointerType: string;
        target: EventTarget | null;
        shiftKey: boolean;
    }> = {},
): PointerEvent {
    return {
        clientX: overrides.clientX ?? 0,
        clientY: overrides.clientY ?? 0,
        pointerId: overrides.pointerId ?? 1,
        pointerType: overrides.pointerType ?? 'mouse',
        target: overrides.target ?? null,
        shiftKey: overrides.shiftKey ?? false,
        preventDefault: vi.fn(),
    } as unknown as PointerEvent;
}

function makeGroup(id: number, pieceIds: number[], position = { x: 0, y: 0 }): PieceGroup {
    const pieces = new Map<number, { x: number; y: number }>();
    for (const pid of pieceIds) pieces.set(pid, { x: 0, y: 0 });
    return { id, pieces, position, rotation: 0 };
}

function makeState(groups: PieceGroup[]): GameState {
    return makeGameState({ groups });
}

describe('setupInteraction', () => {
    it('cleanup() removes container listeners', () => {
        const container = createFakeContainer();
        const cleanup = setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(),
            viewportTransform: new ViewportTransform(),
            getState: () => makeState([makeGroup(1, [1])]),
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
        });

        cleanup();

        expect(container.removeEventListener).toHaveBeenCalledWith('pointerdown', expect.any(Function));
        expect(container.removeEventListener).toHaveBeenCalledWith('pointermove', expect.any(Function));
        expect(container.removeEventListener).toHaveBeenCalledWith('pointerup', expect.any(Function));
        expect(container.removeEventListener).toHaveBeenCalledWith('pointercancel', expect.any(Function));
        expect(container.removeEventListener).toHaveBeenCalledWith('wheel', expect.any(Function));
    });

    it('a piece tap in select-mode toggles selection', () => {
        const container = createFakeContainer();
        const renderer = createFakeRenderer(() => 3);
        const selectionManager = new SelectionManager();
        selectionManager.toolActive = true;

        const state = makeState([makeGroup(7, [3])]);

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            selectionManager,
        });

        const tableTarget = container as unknown as EventTarget;

        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, clientX: 100, clientY: 100 }));
        container.fire('pointerup', fakePointerEvent({ target: tableTarget, clientX: 101, clientY: 100 }));

        expect(selectionManager.isSelected(7)).toBe(true);
        expect(renderer.setGroupSelected).toHaveBeenCalledWith(7, true);
    });

    it('a piece drag triggers setGroupDragging(true) on start and onDrop on end', () => {
        const container = createFakeContainer();
        const renderer = createFakeRenderer(() => 3);
        const onStateChanged = vi.fn();
        const onDrop = vi.fn();
        const state = makeState([makeGroup(7, [3])]);

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged,
            onDrop,
            onViewportChanged: vi.fn(),
        });

        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));
        expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, true);

        container.fire('pointerup', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));
        expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, false);
        expect(onDrop).toHaveBeenCalledWith(7);
    });

    it('asks the given frame requester to draw a drag', () => {
        const container = createFakeContainer();
        const renderer = createFakeRenderer(() => 3);
        const state = makeState([makeGroup(7, [3])]);
        const onStateChanged = vi.fn();
        const requested: Array<(now: number) => void> = [];

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged,
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            requestFrame: (run) => {
                requested.push(run);
                return () => {};
            },
        });

        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
        onStateChanged.mockClear();
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

        expect(requested).toHaveLength(1);
        expect(onStateChanged).not.toHaveBeenCalled();
        requested[0](0);
        expect(onStateChanged).toHaveBeenCalledOnce();
    });

    it('asks the given frame requester for the frames of an edge auto-pan', () => {
        const container = createFakeContainer();
        const state = makeState([makeGroup(7, [3])]);
        const requested: Array<(now: number) => void> = [];

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 3),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            panViewport: vi.fn(),
            requestFrame: (run) => {
                requested.push(run);
                return () => {};
            },
        });

        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
        vi.mocked(globalThis.requestAnimationFrame).mockClear();
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 5, clientY: 100 }));

        expect(requested).toHaveLength(2);
        expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled();
    });

    it('a near-miss background press grabs a nearby piece via the probe', () => {
        const container = createFakeContainer();
        const renderer = createFakeRenderer();
        const onDrop = vi.fn();
        renderer.pieceIdAtPoint = vi.fn((p: { x: number; y: number }) =>
            Math.hypot(p.x - 100, p.y - 100) <= 8 ? 3 : null);
        const state = makeState([makeGroup(7, [3])]);

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop,
            onViewportChanged: vi.fn(),
            panViewport: vi.fn(),
        });

        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

        expect(renderer.pieceIdAtPoint).toHaveBeenCalled();
        expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, true);

        container.fire('pointerup', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));
        expect(onDrop).toHaveBeenCalledWith(7);
    });

    it('a background press with no nearby piece pans instead of grabbing', () => {
        const container = createFakeContainer();
        const renderer = createFakeRenderer();
        const onDrop = vi.fn();
        const onViewportChanged = vi.fn();
        const state = makeState([makeGroup(7, [3])]);

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop,
            onViewportChanged,
            panViewport: vi.fn(),
        });

        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
        container.fire('pointermove', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 130, clientY: 100 }));
        container.fire('pointermove', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 150, clientY: 100 }));

        expect(renderer.pieceIdAtPoint).toHaveBeenCalled();
        expect(renderer.setGroupDragging).not.toHaveBeenCalled();
        expect(onViewportChanged).toHaveBeenCalled();
        expect(onDrop).not.toHaveBeenCalled();
    });

    describe('press classification', () => {
        function setupPress(pieceAt: (point: { x: number; y: number }) => number | null) {
            const container = createFakeContainer();
            const renderer = createFakeRenderer(pieceAt);
            const onDrop = vi.fn();
            const onViewportChanged = vi.fn();
            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => makeState([makeGroup(7, [3])]),
                onStateChanged: vi.fn(),
                onDrop,
                onViewportChanged,
                panViewport: vi.fn(),
            });
            return { container, renderer, onDrop, onViewportChanged };
        }

        function pressAndDrag(container: FakeContainer, target: EventTarget): void {
            container.fire('pointerdown', fakePointerEvent({ target, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ target, pointerId: 1, clientX: 130, clientY: 100 }));
            container.fire('pointerup', fakePointerEvent({ target, pointerId: 1, clientX: 130, clientY: 100 }));
        }

        it('a table press directly on a piece classifies via pieceIdAtPoint', () => {
            const { container, renderer, onDrop } = setupPress((p) => (p.x === 100 && p.y === 100 ? 3 : null));

            pressAndDrag(container, container as unknown as EventTarget);

            expect(renderer.pieceIdAtPoint).toHaveBeenCalledWith({ x: 100, y: 100 });
            expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, true);
            expect(onDrop).toHaveBeenCalledWith(7);
        });

        it('a press whose target is an element inside the puzzle table classifies by point', () => {
            const { container, renderer, onDrop } = setupPress((p) => (p.x === 100 && p.y === 100 ? 3 : null));
            const table = document.createElement('div');
            markPuzzleTable(table);
            const child = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            table.appendChild(child);

            pressAndDrag(container, child);

            expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, true);
            expect(onDrop).toHaveBeenCalledWith(7);
        });

        it('a table press near a piece falls back to the 8px probe', () => {
            const { container, renderer, onDrop } = setupPress((p) =>
                p.x === 100 && p.y === 100 ? null : Math.hypot(p.x - 100, p.y - 100) <= 8 ? 3 : null);

            pressAndDrag(container, container as unknown as EventTarget);

            expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, true);
            expect(onDrop).toHaveBeenCalledWith(7);
        });

        it('a press on a non-table element is ignored', () => {
            const { container, renderer, onDrop, onViewportChanged } = setupPress(() => 3);

            pressAndDrag(container, document.createElement('button'));

            expect(renderer.pieceIdAtPoint).not.toHaveBeenCalled();
            expect(renderer.setGroupDragging).not.toHaveBeenCalled();
            expect(onViewportChanged).not.toHaveBeenCalled();
            expect(onDrop).not.toHaveBeenCalled();
        });

        it('wheel (no point) on the table classifies as background', () => {
            const { container, renderer, onViewportChanged } = setupPress(() => 3);

            container.fire('wheel', {
                target: container,
                clientX: 100,
                clientY: 100,
                deltaX: 0,
                deltaY: -100,
                deltaMode: 0,
                ctrlKey: true,
                preventDefault: vi.fn(),
            } as unknown as WheelEvent);

            expect(renderer.pieceIdAtPoint).not.toHaveBeenCalled();
            expect(onViewportChanged).toHaveBeenCalled();
        });
    });

    it('a pointercancel during drag clears dragging visual without calling onDrop', () => {
        const container = createFakeContainer();
        const renderer = createFakeRenderer(() => 3);
        const onDrop = vi.fn();
        const state = makeState([makeGroup(7, [3])]);

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop,
            onViewportChanged: vi.fn(),
        });

        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));
        container.fire('pointercancel', fakePointerEvent({ pointerId: 1 }));

        expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, false);
        expect(onDrop).not.toHaveBeenCalled();
    });

    describe('rotation focus', () => {
        it('a piece tap sets focus on that group, regardless of multi-select state', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const rotationFocus = new RotationFocus();
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, clientX: 100, clientY: 100 }));
            container.fire('pointerup', fakePointerEvent({ target: tableTarget, clientX: 101, clientY: 100 }));

            expect(rotationFocus.focusedGroupId).toBe(7);
        });

        it('a piece tap also still toggles multi-select when the tool is active', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const rotationFocus = new RotationFocus();
            const selectionManager = new SelectionManager();
            selectionManager.toolActive = true;
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                selectionManager,
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, clientX: 100, clientY: 100 }));
            container.fire('pointerup', fakePointerEvent({ target: tableTarget, clientX: 101, clientY: 100 }));

            expect(selectionManager.isSelected(7)).toBe(true);
            expect(rotationFocus.focusedGroupId).toBe(7);
        });

        it('a piece drag start clears focus', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const rotationFocus = new RotationFocus();
            rotationFocus.setFocus(7);
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

            expect(rotationFocus.focusedGroupId).toBeNull();
        });

        it('a background tap clears focus', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer();
            const rotationFocus = new RotationFocus();
            rotationFocus.setFocus(7);
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointerup', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 101, clientY: 100 }));

            expect(rotationFocus.focusedGroupId).toBeNull();
        });

        it('a background pan start clears focus', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer();
            const rotationFocus = new RotationFocus();
            rotationFocus.setFocus(7);
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                panViewport: vi.fn(),
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 130, clientY: 100 }));

            expect(rotationFocus.focusedGroupId).toBeNull();
        });

        it('a wheel zoom clears focus', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const rotationFocus = new RotationFocus();
            rotationFocus.setFocus(7);
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            const wheelEvt = {
                deltaY: -100,
                clientX: 50,
                clientY: 50,
                target: tableTarget,
                preventDefault: vi.fn(),
            } as unknown as WheelEvent;

            container.fire('wheel', wheelEvt);

            expect(rotationFocus.focusedGroupId).toBeNull();
        });

        it('a pinch start clears focus', () => {
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const rotationFocus = new RotationFocus();
            rotationFocus.setFocus(7);
            const state = makeState([makeGroup(7, [3])]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                rotationFocus,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0 }));
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 2, pointerType: 'touch', clientX: 100, clientY: 0 }));

            expect(rotationFocus.focusedGroupId).toBeNull();
        });
    });

    describe('offset drag', () => {
        it('does NOT apply when dragging a multi-selection', () => {
            vi.mocked(loadOffsetDragPreference).mockReturnValue(true);
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const selectionManager = new SelectionManager();
            selectionManager.toolActive = true;

            const group7 = makeGroup(7, [3], { x: 0, y: 0 });
            const group8 = makeGroup(8, [4], { x: 0, y: 0 });
            selectionManager.select(7);
            selectionManager.select(8);
            const state = makeState([group7, group8]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                selectionManager,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

            expect(group7.position.y).toBe(0);
        });

        it('does NOT apply when dragging a multi-piece group within a multi-selection', () => {
            vi.mocked(loadOffsetDragPreference).mockReturnValue(true);
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const selectionManager = new SelectionManager();
            selectionManager.toolActive = true;

            const group7 = makeGroup(7, [3, 4], { x: 0, y: 0 });
            const group8 = makeGroup(8, [5], { x: 0, y: 0 });
            selectionManager.select(7);
            selectionManager.select(8);
            const state = makeState([group7, group8]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                selectionManager,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

            expect(group7.position.y).toBe(0);
        });

        it('still applies when the multi-select tool has only one group selected', () => {
            vi.mocked(loadOffsetDragPreference).mockReturnValue(true);
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);
            const selectionManager = new SelectionManager();
            selectionManager.toolActive = true;

            const group7 = makeGroup(7, [3], { x: 0, y: 0 });
            selectionManager.select(7);
            const state = makeState([group7]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                selectionManager,
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

            expect(group7.position.y).toBe(-50);
        });

        it('applies when dragging a single multi-piece group', () => {
            vi.mocked(loadOffsetDragPreference).mockReturnValue(true);
            const container = createFakeContainer();
            const renderer = createFakeRenderer(() => 3);

            const group7 = makeGroup(7, [3, 4], { x: 0, y: 0 });
            const state = makeState([group7]);

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer,
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
            });

            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 100, clientY: 100 }));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 120, clientY: 100 }));

            expect(group7.position.y).toBe(-50);
        });
    });
});

describe('snap proximity rotation', () => {
    beforeEach(() => {
        vi.mocked(loadOffsetDragPreference).mockReturnValue(false);
    });

    const D = 40;
    const T = 20;

    function makeFreeRotationState(rotationMode: GameState['rotationMode'] = 'free'): GameState {
        const { piece0, piece1 } = makeMatedPiecePair();
        const group7 = makeCenteredGroup(7, 0, { x: 50, y: 50 });
        const group8 = makeCenteredGroup(8, 1, { x: 150 + D, y: 50 }, 18);
        return makeGameState({ pieces: [piece0, piece1], groups: [group7, group8], rotationMode });
    }

    const getSnapTolerances = () => ({ tolerancePx: D, rotationToleranceDeg: T });

    const midpointCenterX = 150 + D * (F + 0.5 * (1 - F));
    const toXMidpoint = 320 + (midpointCenterX - (150 + D));
    const canceledDragStartX = midpointCenterX - 50;

    function dragPieceOne(container: FakeContainer, toX: number): void {
        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 300, clientY: 300 }));
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 320, clientY: 300 }));
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: toX, clientY: 300 }));
    }

    it('rotates the dragged group toward a nearby mate during a free-rotation drag', () => {
        const container = createFakeContainer();
        const state = makeFreeRotationState();

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 1),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            getSnapTolerances,
        });

        dragPieceOne(container, toXMidpoint);

        expect(state.groupsById.get(8)!.rotation).toBeCloseTo(10);
    });

    it('does not rotate the dragged group toward a mate the player cannot grab', () => {
        const container = createFakeContainer();
        const state = makeFreeRotationState();

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 1),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            getSnapTolerances,
            canGrab: (id) => id !== 7,
        });

        dragPieceOne(container, toXMidpoint);

        expect(state.groupsById.get(8)!.rotation).toBeCloseTo(18);
    });

    it('does not rotate when rotation mode is not free', () => {
        const container = createFakeContainer();
        const state = makeFreeRotationState('quarter-turn');

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 1),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            getSnapTolerances,
        });

        dragPieceOne(container, toXMidpoint);

        expect(state.groupsById.get(8)!.rotation).toBeCloseTo(18);
    });

    it.each(['pointerup', 'pointercancel'] as const)(
        'drops the snap-proximity context when a single-group drag ends with %s, so a later multi-selection drag is never assisted by it',
        (ending) => {
            const container = createFakeContainer();
            const { piece0, piece1 } = makeMatedPiecePair();
            const state = makeGameState({
                pieces: [piece0, piece1, makeRectPiece({ id: 2 })],
                groups: [
                    makeCenteredGroup(7, 0, { x: 50, y: 50 }),
                    makeCenteredGroup(8, 1, { x: 150 + D, y: 50 }, 18),
                    makeCenteredGroup(9, 2, { x: 500, y: 400 }),
                ],
                rotationMode: 'free',
            });
            const selectionManager = new SelectionManager();
            const pendingFrames: FrameRequestCallback[] = [];
            globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => pendingFrames.push(cb));

            setupInteraction({
                container: container as unknown as HTMLElement,
                renderer: createFakeRenderer(() => 1),
                viewportTransform: new ViewportTransform(),
                getState: () => state,
                onStateChanged: vi.fn(),
                onDrop: vi.fn(),
                onViewportChanged: vi.fn(),
                selectionManager,
                getSnapTolerances,
            });

            dragPieceOne(container, toXMidpoint);
            expect(state.groupsById.get(8)!.rotation).toBeCloseTo(10);
            container.fire(ending, fakePointerEvent({ pointerId: 1, clientX: toXMidpoint, clientY: 300 }));
            pendingFrames.splice(0).forEach((frame) => frame(0));
            const rotationAfterEnd = state.groupsById.get(8)!.rotation;

            selectionManager.toolActive = true;
            selectionManager.select(8);
            selectionManager.select(9);
            const tableTarget = container as unknown as EventTarget;
            container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 300, clientY: 300 }));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 320, clientY: 300 }));
            pendingFrames.splice(0).forEach((frame) => frame(0));
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 286, clientY: 300 }));

            expect(state.groupsById.get(8)!.rotation).toBeCloseTo(rotationAfterEnd);
        },
    );

    it('rotates a group held at the canceled-drag start position, so the cancel test is not vacuous', () => {
        vi.mocked(globalThis.requestAnimationFrame).mockImplementation((cb) => {
            cb(0);
            return 1;
        });
        const container = createFakeContainer();
        const state = makeFreeRotationState();
        state.groupsById.get(8)!.position.x = canceledDragStartX;

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 1),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            getSnapTolerances,
        });

        dragPieceOne(container, 300);

        expect(state.groupsById.get(8)!.rotation).not.toBeCloseTo(18);
    });

    it('stops rotating before a canceled drag restores the group, so the restore does not rotate it', () => {
        vi.mocked(globalThis.requestAnimationFrame).mockImplementation((cb) => {
            cb(0);
            return 1;
        });
        const container = createFakeContainer();
        const state = makeFreeRotationState();
        state.groupsById.get(8)!.position.x = canceledDragStartX;

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 1),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            getSnapTolerances,
        });

        dragPieceOne(container, 600);
        container.fire('pointercancel', fakePointerEvent({ pointerId: 1 }));

        expect(state.groupsById.get(8)!.rotation).toBeCloseTo(18);
    });

    it('does not rotate during a multi-selection drag', () => {
        const container = createFakeContainer();
        const state = makeFreeRotationState();
        const selectionManager = new SelectionManager();
        selectionManager.toolActive = true;
        selectionManager.select(7);
        selectionManager.select(8);

        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 1),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            selectionManager,
            getSnapTolerances,
        });

        dragPieceOne(container, toXMidpoint);

        expect(state.groupsById.get(8)!.rotation).toBeCloseTo(18);
    });
});

describe('setupInteraction — table edits', () => {
    let frames: FrameRequestCallback[];

    beforeEach(() => {
        vi.mocked(loadOffsetDragPreference).mockReturnValue(false);
        frames = [];
        globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => frames.push(cb));
    });

    function setup(opts: { selected?: number[]; panViewport?: () => void } = {}) {
        const container = createFakeContainer();
        const renderer = createFakeRenderer(() => 3);
        const state = makeState([
            makeGroup(7, [3], { x: 10, y: 20 }),
            makeGroup(8, [4], { x: 200, y: 100 }),
        ]);
        const selectionManager = new SelectionManager();
        if (opts.selected) {
            selectionManager.toolActive = true;
            selectionManager.selectMany(opts.selected);
        }
        const edits: TableEdit[] = [];
        const tableEdits = createTableEdits({ getState: () => state, renderer });
        tableEdits.setListener((edit) => edits.push(edit));
        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            panViewport: opts.panViewport,
            selectionManager,
            tableEdits,
        });
        const press = (pointerId: number, clientX: number) => container.fire('pointerdown', fakePointerEvent({
            target: container as unknown as EventTarget, pointerId, pointerType: 'touch', clientX, clientY: 300,
        }));
        const moveTo = (clientX: number, clientY = 300) =>
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX, clientY }));
        const startDrag = () => {
            press(1, 300);
            moveTo(320);
        };
        return { container, renderer, state, edits, press, moveTo, startDrag };
    }

    it('reports a drag as hold, moves, then nothing until the drop', () => {
        const { container, edits, startDrag, moveTo } = setup();

        startDrag();
        moveTo(330, 305);

        expect(edits).toEqual([
            { kind: 'hold', groupIds: [7], raised: [7] },
            { kind: 'move', groups: [{ id: 7, x: 20, y: 25, rotation: 0 }] },
        ]);

        container.fire('pointerup', fakePointerEvent({ pointerId: 1, clientX: 330, clientY: 305 }));
        expect(edits).toHaveLength(2);
    });

    it('holds every selected group and raises the dragged one last', () => {
        const { renderer, edits, startDrag } = setup({ selected: [8, 7] });

        startDrag();

        expect(edits).toEqual([{ kind: 'hold', groupIds: [7, 8], raised: [8, 7] }]);
        expect(vi.mocked(renderer.bringGroupToFront).mock.calls).toEqual([[8], [7]]);
        expect(renderer.setGroupDragging).toHaveBeenCalledWith(7, true);
        expect(renderer.setGroupDragging).toHaveBeenCalledWith(8, true);
    });

    it('moves every selected group in one move edit', () => {
        const { edits, startDrag, moveTo } = setup({ selected: [7, 8] });

        startDrag();
        moveTo(330);

        expect(edits.slice(1)).toEqual([{
            kind: 'move',
            groups: [
                { id: 7, x: 20, y: 20, rotation: 0 },
                { id: 8, x: 210, y: 100, rotation: 0 },
            ],
        }]);
    });

    it('reports the lift of an offset drag as a move', () => {
        vi.mocked(loadOffsetDragPreference).mockReturnValue(true);
        const { edits, startDrag } = setup();

        startDrag();

        expect(edits.slice(1)).toEqual([
            { kind: 'move', groups: [{ id: 7, x: 10, y: -30, rotation: 0 }] },
        ]);
    });

    it('reports an auto-pan step as a move', () => {
        const { state, edits, startDrag, moveTo } = setup({ panViewport: vi.fn() });
        startDrag();
        moveTo(5);
        edits.length = 0;

        frames.splice(0).forEach((frame) => frame(16));
        frames.splice(0).forEach((frame) => frame(32));

        expect(edits).toEqual([{ kind: 'move', groups: readGroupTransforms(state, [7]) }]);
    });

    it.each([
        ['pointercancel', (s: ReturnType<typeof setup>) =>
            s.container.fire('pointercancel', fakePointerEvent({ pointerId: 1 }))],
        ['a second pointer', (s: ReturnType<typeof setup>) => s.press(2, 400)],
    ])('releases every group of a drag canceled by %s at its starting transforms', (_name, cancelDrag) => {
        const s = setup({ selected: [7, 8] });
        const before = readGroupTransforms(s.state, [7, 8]);

        s.startDrag();
        s.moveTo(360, 340);
        expect(readGroupTransforms(s.state, [7, 8])).not.toEqual(before);
        cancelDrag(s);

        expect(s.edits.filter((edit) => edit.kind === 'commit')).toEqual([
            { kind: 'commit', groups: before, merges: [], raised: [], released: [7, 8] },
        ]);
        expect(s.edits.at(-1)?.kind).toBe('commit');
    });
});

describe('setupInteraction — marquee routing', () => {
    function dragBackground(
        container: ReturnType<typeof createFakeContainer>,
        opts: { shiftKey?: boolean } = {},
    ): void {
        const target = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({
            pointerId: 1, clientX: 0, clientY: 0, target, ...opts,
        }));
        container.fire('pointermove', fakePointerEvent({
            pointerId: 1, clientX: 40, clientY: 40, target, ...opts,
        }));
        container.fire('pointerup', fakePointerEvent({
            pointerId: 1, clientX: 40, clientY: 40, target, ...opts,
        }));
    }

    function setup(container: ReturnType<typeof createFakeContainer>, selectionManager: SelectionManager) {
        setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(),
            viewportTransform: new ViewportTransform(),
            getState: () => makeGameState(),
            onStateChanged: vi.fn(),
            onDrop: vi.fn(),
            onViewportChanged: vi.fn(),
            selectionManager,
        });
    }

    it('draws a marquee (appends an overlay) when the marquee is active', () => {
        const container = createFakeContainer();
        const selectionManager = new SelectionManager();
        selectionManager.toggleMarquee();
        setup(container, selectionManager);

        dragBackground(container);

        expect(container.appendChild).toHaveBeenCalled();
    });

    it('pans (no overlay) when multi-select is on but the marquee is off', () => {
        const container = createFakeContainer();
        const selectionManager = new SelectionManager();
        selectionManager.toolActive = true;
        setup(container, selectionManager);

        dragBackground(container);

        expect(container.appendChild).not.toHaveBeenCalled();
    });

    it('pans (no overlay) when both are off and no Shift', () => {
        const container = createFakeContainer();
        const selectionManager = new SelectionManager();
        setup(container, selectionManager);

        dragBackground(container);

        expect(container.appendChild).not.toHaveBeenCalled();
    });

    it('Shift+drag draws a marquee and enables multi-select without arming the marquee', () => {
        const container = createFakeContainer();
        const selectionManager = new SelectionManager();
        setup(container, selectionManager);

        dragBackground(container, { shiftKey: true });

        expect(selectionManager.toolActive).toBe(true);
        expect(selectionManager.marqueeActive).toBe(false);
        expect(container.appendChild).toHaveBeenCalled();
    });
});

describe('setupInteraction — drag render batching', () => {
    let frames: Map<number, FrameRequestCallback>;
    let frameTime: number;

    function runFrame(): void {
        frameTime += 16;
        for (const [id, cb] of Array.from(frames)) {
            if (!frames.delete(id)) continue;
            cb(frameTime);
        }
    }

    beforeEach(() => {
        frames = new Map();
        frameTime = 0;
        let nextId = 1;
        globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
            frames.set(nextId, cb);
            return nextId++;
        });
        globalThis.cancelAnimationFrame = vi.fn((id: number) => { frames.delete(id); });
    });

    function startDrag(opts: { panViewport?: () => void } = {}) {
        const container = createFakeContainer();
        const onStateChanged = vi.fn();
        const onDrop = vi.fn();
        const state = makeState([makeGroup(7, [3])]);
        const cleanup = setupInteraction({
            container: container as unknown as HTMLElement,
            renderer: createFakeRenderer(() => 3),
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged,
            onDrop,
            onViewportChanged: vi.fn(),
            panViewport: opts.panViewport,
        });
        const tableTarget = container as unknown as EventTarget;
        container.fire('pointerdown', fakePointerEvent({ target: tableTarget, pointerId: 1, clientX: 300, clientY: 300 }));
        container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX: 320, clientY: 300 }));
        runFrame();
        onStateChanged.mockClear();
        const move = (clientX: number, clientY = 300) =>
            container.fire('pointermove', fakePointerEvent({ pointerId: 1, clientX, clientY }));
        return { container, onStateChanged, onDrop, cleanup, state, move };
    }

    it('renders drag moves at most once per animation frame', () => {
        const { onStateChanged, state, move } = startDrag();

        move(330);
        move(340);
        move(350);
        expect(onStateChanged).not.toHaveBeenCalled();

        runFrame();
        expect(onStateChanged).toHaveBeenCalledOnce();
        expect(state.groupsById.get(7)!.position.x).toBe(30);
    });

    it('renders a pending move before the drop runs', () => {
        const { container, onStateChanged, onDrop, move } = startDrag();

        move(330);
        container.fire('pointerup', fakePointerEvent({ pointerId: 1, clientX: 330, clientY: 300 }));

        expect(onStateChanged).toHaveBeenCalledOnce();
        expect(onStateChanged.mock.invocationCallOrder[0]).toBeLessThan(onDrop.mock.invocationCallOrder[0]);
    });

    it('renders a pending move when the drag is cancelled', () => {
        const { container, onStateChanged, move } = startDrag();

        move(330);
        container.fire('pointercancel', fakePointerEvent({ pointerId: 1 }));

        expect(onStateChanged).toHaveBeenCalled();
        expect(frames.size).toBe(0);
    });

    it('drops a pending move render on teardown', () => {
        const { onStateChanged, cleanup, move } = startDrag();

        move(330);
        cleanup();
        runFrame();

        expect(onStateChanged).not.toHaveBeenCalled();
    });

    it('renders within the auto-pan frame while the pointer rests in the edge zone', () => {
        const panViewport = vi.fn();
        const { onStateChanged, move } = startDrag({ panViewport });
        move(5);
        runFrame();
        onStateChanged.mockClear();

        runFrame();

        expect(panViewport).toHaveBeenCalledOnce();
        expect(onStateChanged).toHaveBeenCalledOnce();
    });

    it('renders once in a frame where a move and an auto-pan tick coincide', () => {
        const { onStateChanged, move } = startDrag({ panViewport: vi.fn() });
        move(5);
        runFrame();
        onStateChanged.mockClear();

        move(4);
        runFrame();

        expect(onStateChanged).toHaveBeenCalledOnce();
    });
});

describe('setupInteraction — groups the player cannot grab', () => {
    let frames: FrameRequestCallback[];

    beforeEach(() => {
        vi.mocked(loadOffsetDragPreference).mockReturnValue(false);
        frames = [];
        globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => frames.push(cb));
    });

    function setup({ selected = [], held = [] }: { selected?: number[]; held?: number[] } = {}) {
        const container = createFakeContainer();
        const renderer = createFakeRenderer(() => 3);
        const state = makeGameState({
            pieces: [3, 4, 5].map((id) => makeRectPiece({ id })),
            groups: [
                makeGroup(7, [3], { x: 10, y: 20 }),
                makeGroup(8, [4], { x: 200, y: 100 }),
                makeGroup(9, [5], { x: 300, y: 100 }),
            ],
        });
        const selectionManager = new SelectionManager();
        if (selected.length > 0) {
            selectionManager.toolActive = true;
            selectionManager.selectMany(selected);
        }
        const rotationFocus = new RotationFocus();
        const heldByOthers = new Set(held);
        const edits: TableEdit[] = [];
        const tableEdits = createTableEdits({ getState: () => state, renderer });
        tableEdits.setListener((edit) => edits.push(edit));
        const onDrop = vi.fn();
        const interaction = setupInteraction({
            container: container as unknown as HTMLElement,
            renderer,
            viewportTransform: new ViewportTransform(),
            getState: () => state,
            onStateChanged: vi.fn(),
            onDrop,
            onViewportChanged: vi.fn(),
            panViewport: vi.fn(),
            selectionManager,
            rotationFocus,
            tableEdits,
            canGrab: (id) => !heldByOthers.has(id),
        });
        const target = container as unknown as EventTarget;
        const press = () => container.fire('pointerdown', fakePointerEvent({ target, clientX: 300, clientY: 300 }));
        const moveTo = (clientX: number) => container.fire('pointermove', fakePointerEvent({ clientX, clientY: 300 }));
        const release = (clientX: number) => container.fire('pointerup', fakePointerEvent({ clientX, clientY: 300 }));
        const startDrag = () => {
            press();
            moveTo(320);
        };
        const xOf = (id: number) => state.groupsById.get(id)!.position.x;
        const idsIn = (edit: TableEdit) => (edit.kind === 'hold' ? edit.groupIds : edit.groups.map(({ id }) => id));
        return {
            container, renderer, selectionManager, rotationFocus, edits, onDrop, interaction,
            state, heldByOthers, press, moveTo, release, startDrag, xOf, idsIn,
        };
    }

    it('starts no drag on one', () => {
        const { renderer, edits, onDrop, startDrag, moveTo, release, xOf } = setup({ held: [7] });

        startDrag();
        moveTo(340);
        release(340);

        expect(edits).toEqual([]);
        expect(xOf(7)).toBe(10);
        expect(renderer.setGroupDragging).not.toHaveBeenCalled();
        expect(onDrop).not.toHaveBeenCalled();
    });

    it('neither selects nor focuses one on a tap', () => {
        const { selectionManager, rotationFocus, press, release } = setup({ held: [7], selected: [8] });

        press();
        release(300);

        expect([...selectionManager.selectedGroupIds]).toEqual([8]);
        expect(rotationFocus.focusedGroupId).toBeNull();
    });

    it('leaves one behind, deselected, when the selection is dragged', () => {
        const { selectionManager, edits, startDrag, moveTo, xOf, idsIn } = setup({ selected: [7, 8, 9], held: [8] });

        startDrag();
        moveTo(330);

        expect(edits.map(idsIn)).toEqual([[7, 9], [7, 9]]);
        expect(xOf(8)).toBe(200);
        expect([...selectionManager.selectedGroupIds]).toEqual([7, 9]);
    });

    it('leaves one out of a marquee', () => {
        const { container, renderer, selectionManager } = setup({ held: [8] });
        vi.mocked(renderer.pieceIdAtPoint).mockReturnValue(null);
        const target = container as unknown as EventTarget;
        const from = { target, shiftKey: true, clientX: -500, clientY: -500 };
        container.fire('pointerdown', fakePointerEvent(from));
        container.fire('pointermove', fakePointerEvent({ ...from, clientX: -480 }));
        container.fire('pointermove', fakePointerEvent({ ...from, clientX: 2000, clientY: 2000 }));
        container.fire('pointerup', fakePointerEvent({ ...from, clientX: 2000, clientY: 2000 }));

        expect([...selectionManager.selectedGroupIds]).toEqual([7, 9]);
    });

    it('ends the drag without another edit when its only group is lost', () => {
        const { renderer, edits, onDrop, interaction, startDrag, moveTo, release, xOf } = setup();
        startDrag();
        moveTo(5);
        const before = xOf(7);
        edits.length = 0;

        interaction.dropGroups([7]);
        frames.splice(0).forEach((frame) => frame(16));
        frames.splice(0).forEach((frame) => frame(32));
        moveTo(360);
        release(360);

        expect(edits).toEqual([]);
        expect(xOf(7)).toBe(before);
        expect(renderer.setGroupDragging).toHaveBeenLastCalledWith(7, false);
        expect(onDrop).not.toHaveBeenCalled();
    });

    it('commits nothing when a drag that lost its only group is canceled', () => {
        const { container, edits, interaction, startDrag } = setup();
        startDrag();
        edits.length = 0;

        interaction.dropGroups([7]);
        container.fire('pointercancel', fakePointerEvent());

        expect(edits).toEqual([]);
    });

    it.each([
        ['another selected group', 8, 7, [7, 9]],
        ['the group under the pointer', 7, 8, [8, 9]],
    ])('goes on with the rest of the selection when it loses %s', (_name, lost, dropped, rest) => {
        const s = setup({ selected: [7, 8, 9] });
        s.startDrag();
        s.moveTo(330);
        const lostAt = s.xOf(lost);
        const restAt = rest.map(s.xOf);
        s.edits.length = 0;

        s.interaction.dropGroups([lost]);
        s.moveTo(350);
        s.release(350);

        expect(s.edits.map(s.idsIn)).toEqual([rest]);
        expect(s.xOf(lost)).toBe(lostAt);
        expect(rest.map(s.xOf)).toEqual(restAt.map((x) => x + 20));
        expect(s.renderer.setGroupDragging).toHaveBeenCalledWith(lost, false);
        expect([...s.selectionManager.selectedGroupIds]).toEqual(rest);
        expect(s.onDrop).toHaveBeenCalledExactlyOnceWith(dropped);
    });

    it('auto-pans the rest, not the lost group, when it loses the group under the pointer at the edge', () => {
        const s = setup({ selected: [7, 8, 9] });
        const runFrames = (times: number[]) => times.forEach((time) => frames.splice(0).forEach((frame) => frame(time)));
        s.startDrag();
        s.moveTo(5);
        runFrames([16, 32]);

        s.interaction.dropGroups([7]);
        const lostAt = s.xOf(7);
        const restAt = [s.xOf(8), s.xOf(9)];
        runFrames([48, 64, 80]);

        expect(s.xOf(7)).toBe(lostAt);
        expect(s.xOf(8)).not.toBe(restAt[0]);
        expect(s.xOf(9)).not.toBe(restAt[1]);
    });

    it('does not hand the drag to a group that joined the selection after it began', () => {
        const s = setup({ selected: [7, 8] });
        s.startDrag();
        s.selectionManager.deselect(8);
        s.selectionManager.select(9);

        s.interaction.dropGroups([7]);
        s.moveTo(350);

        expect(() => s.container.fire('pointercancel', fakePointerEvent())).not.toThrow();
        expect(s.xOf(9)).toBe(300);
    });

    it('puts the rest back where it started when the drag is canceled after the group under the pointer was lost', () => {
        const { container, edits, interaction, startDrag, moveTo, xOf, idsIn } = setup({ selected: [7, 8, 9] });
        startDrag();
        moveTo(350);
        interaction.dropGroups([7]);
        moveTo(380);
        container.fire('pointercancel', fakePointerEvent());

        expect([xOf(8), xOf(9)]).toEqual([200, 300]);
        const commits = edits.filter(({ kind }) => kind === 'commit');
        expect(commits.map(idsIn)).toEqual([[8, 9]]);
    });

    it.each([
        ['the pointer goes up', ({ release }: ReturnType<typeof setup>) => release(350)],
        ['the drag is canceled', ({ container }: ReturnType<typeof setup>) => container.fire('pointercancel', fakePointerEvent())],
        ['the room refuses the groups', ({ interaction }: ReturnType<typeof setup>) => interaction.dropGroups([7, 8])],
    ])('shows no group as dragged once %s after the group under the pointer was merged into another', (_name, finish) => {
        const s = setup({ selected: [7, 8] });
        const shown = new Set<number>();
        vi.mocked(s.renderer.setGroupDragging).mockImplementation((id, on) => {
            if (on) shown.add(id);
            else shown.delete(id);
        });
        s.startDrag();
        expect([...shown]).toEqual([7, 8]);

        removeGroup(s.state, 7);
        s.selectionManager.handleMerge(7, 9);
        finish(s);

        expect([...shown]).toEqual([]);
    });

    it('deselects lost groups, and passes over unknown ones, with no drag in progress', () => {
        const { selectionManager, edits, interaction } = setup({ selected: [7, 8] });

        interaction.dropGroups([8, 99]);

        expect([...selectionManager.selectedGroupIds]).toEqual([7]);
        expect(edits).toEqual([]);
    });

    it('deselects groups another player took unless they are being dragged, because the room may still grant those', () => {
        const { selectionManager, interaction, startDrag } = setup({ selected: [7, 8] });

        startDrag();
        interaction.deselectIdleGroups([7, 8]);
        expect([...selectionManager.selectedGroupIds]).toEqual([7, 8]);

        interaction.dropGroups([7]);
        interaction.dropGroups([8]);
        selectionManager.selectMany([7, 8]);
        interaction.deselectIdleGroups([8]);
        expect([...selectionManager.selectedGroupIds]).toEqual([7]);
    });
});
