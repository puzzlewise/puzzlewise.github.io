/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RotationFocus } from '../interaction/rotation-focus.js';
import { createRotateHandle } from './rotate-handle.js';

describe('rotate-handle gesture', () => {
    let container: HTMLElement;
    let rotationFocus: RotationFocus;
    let onRotate: ReturnType<typeof vi.fn>;
    let onCommit: ReturnType<typeof vi.fn>;
    let onRotateStart: ReturnType<typeof vi.fn>;
    let onRotateEnd: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        document.body.replaceChildren();
        container = document.createElement('div');
        document.body.appendChild(container);
        rotationFocus = new RotationFocus();
        onRotate = vi.fn();
        onCommit = vi.fn();
        onRotateStart = vi.fn(() => ({ x: 150, y: 150 }));
        onRotateEnd = vi.fn();

        HTMLButtonElement.prototype.setPointerCapture = vi.fn();
        HTMLButtonElement.prototype.releasePointerCapture = vi.fn();
        HTMLButtonElement.prototype.hasPointerCapture = vi.fn(() => false);
    });

    afterEach(() => {
        document.body.replaceChildren();
        // @ts-expect-error
        delete HTMLButtonElement.prototype.setPointerCapture;
        // @ts-expect-error
        delete HTMLButtonElement.prototype.releasePointerCapture;
        // @ts-expect-error
        delete HTMLButtonElement.prototype.hasPointerCapture;
    });

    function makeHandle(opts: Partial<Parameters<typeof createRotateHandle>[0]> = {}) {
        return createRotateHandle({
            container,
            rotationFocus,
            onRotate: onRotate as (groupId: number, deltaDegrees: number) => void,
            onCommit: onCommit as (groupId: number) => void,
            onRotateStart: onRotateStart as (groupId: number) => { x: number; y: number } | null,
            onRotateEnd: onRotateEnd as (groupId: number) => void,
            getFocusedGroupScreenBounds: () => ({ left: 100, right: 200, top: 100, bottom: 200 }),
            getViewportSize: () => ({ width: 800, height: 600 }),
            getGroupRotationDegrees: () => 0,
            screenToWorld: (cx, cy) => ({ x: cx, y: cy }),
            ...opts,
        });
    }

    function dispatchPointerEvent(target: EventTarget, type: string, init: Partial<PointerEventInit>): void {
        const evt = new PointerEvent(type, { pointerId: 1, bubbles: true, ...init });
        target.dispatchEvent(evt);
    }

    it('emits onRotate with a delta proportional to the angular change', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;

        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });

        expect(onRotate).toHaveBeenCalled();
        const lastCall = onRotate.mock.calls.at(-1)!;
        expect(lastCall[0]).toBe(0);
        expect(lastCall[1]).toBeCloseTo(90, 1);

        handle.destroy();
    });

    it('forces a layout of the attached handle before adding the fade-in class, or the browser skips the transition', () => {
        const layoutStates: boolean[] = [];
        const spy = vi
            .spyOn(Element.prototype, 'getBoundingClientRect')
            .mockImplementation(function (this: Element) {
                if (this.classList.contains('rotate-handle')) {
                    layoutStates.push(
                        container.contains(this) &&
                            !this.classList.contains('rotate-handle--fade-in'),
                    );
                }
                return new DOMRect();
            });
        try {
            const handle = makeHandle();
            handle.show();
            rotationFocus.setFocus(0);
            handle.destroy();
        } finally {
            spy.mockRestore();
        }

        expect(layoutStates).toContain(true);
    });

    it('cancels touchstart on the handle', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        const event = new Event('touchstart', { bubbles: true, cancelable: true });
        button.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);

        handle.destroy();
    });

    it('calls onCommit on pointerup', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
        dispatchPointerEvent(button, 'pointerup', { clientX: 150, clientY: 250 });

        expect(onCommit).toHaveBeenCalledWith(0);

        handle.destroy();
    });

    it('cancels (no onCommit) when a second pointer lands on window', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        const secondFinger = new PointerEvent('pointerdown', {
            pointerId: 2, bubbles: true, clientX: 500, clientY: 500,
        });
        window.dispatchEvent(secondFinger);

        onRotate.mockClear();
        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
        expect(onRotate).not.toHaveBeenCalled();
        expect(onCommit).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('calls onRotateEnd once, without onCommit, when a second pointer cancels the drag, so the host latch is released', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        window.dispatchEvent(
            new PointerEvent('pointerdown', { pointerId: 2, bubbles: true, clientX: 500, clientY: 500 }),
        );

        expect(onRotateEnd).toHaveBeenCalledTimes(1);
        expect(onRotateEnd).toHaveBeenCalledWith(0);
        expect(onCommit).not.toHaveBeenCalled();

        handle.destroy();
    });

    it.each(['hide', 'destroy'] as const)(
        'calls onRotateEnd once, without onCommit, when %s() lands mid-drag, so the host latch is released',
        (teardown) => {
            const handle = makeHandle();
            handle.show();
            rotationFocus.setFocus(0);

            const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
            dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
            handle[teardown]();

            expect(onRotateEnd).toHaveBeenCalledTimes(1);
            expect(onRotateEnd).toHaveBeenCalledWith(0);
            expect(onCommit).not.toHaveBeenCalled();
        },
    );

    it('cancels gesture on pointercancel without calling onCommit', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointercancel', { clientX: 250, clientY: 150 });

        expect(onCommit).not.toHaveBeenCalled();

        onRotate.mockClear();
        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
        expect(onRotate).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('uses the current group rotation to compute additive delta after re-rotation', () => {
        let currentRotation = 0;
        const handle = makeHandle({
            getGroupRotationDegrees: () => currentRotation,
            onRotate: vi.fn((_, delta) => { currentRotation += delta; }),
        });
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        dispatchPointerEvent(button, 'pointermove', { clientX: 220.7, clientY: 220.7 });

        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });

        expect(currentRotation).toBeCloseTo(90, 0);

        handle.destroy();
    });

    it('removes the window pointerdown listener when focus switches mid-drag', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        rotationFocus.setFocus(1);

        onRotate.mockClear();
        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
        expect(onRotate).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('keeps the handle visible while a drag outlasts the idle timeout, and fades it once idle after release', () => {
        vi.useFakeTimers();
        try {
            const handle = makeHandle();
            handle.show();
            rotationFocus.setFocus(7);
            const button = container.querySelector('.rotate-handle') as HTMLButtonElement;

            dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
            vi.advanceTimersByTime(60_000);
            expect(button.isConnected).toBe(true);
            expect(button.classList.contains('rotate-handle--fade-out-slow')).toBe(false);

            dispatchPointerEvent(button, 'pointerup', { clientX: 250, clientY: 150 });
            vi.advanceTimersByTime(60_000);
            expect(button.isConnected).toBe(false);
            handle.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it('calls onRotateStart on pointerdown', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        expect(onRotateStart).toHaveBeenCalledWith(0);

        handle.destroy();
    });

    it('never opens the gesture when the group rotation is unavailable', () => {
        const handle = makeHandle({ getGroupRotationDegrees: () => null });
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        expect(onRotateStart).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('declines the drag when onRotateStart returns null — no onRotate/onCommit/onRotateEnd', () => {
        onRotateStart.mockReturnValue(null);
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
        dispatchPointerEvent(button, 'pointerup', { clientX: 150, clientY: 250 });

        expect(onRotate).not.toHaveBeenCalled();
        expect(onCommit).not.toHaveBeenCalled();
        expect(onRotateEnd).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('calls onRotateEnd (no onCommit) when focus switches mid-drag', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        rotationFocus.setFocus(1);

        expect(onRotateEnd).toHaveBeenCalledWith(0);
        expect(onCommit).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('ignores a second pointerdown from the pointer already dragging, so onRotateStart fires once per drag', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });

        expect(onRotateStart).toHaveBeenCalledTimes(1);

        handle.destroy();
    });

    it('calls onRotateEnd once, without onCommit, when focus clears mid-drag, so the host latch is released', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        rotationFocus.clearFocus();

        expect(onRotateEnd).toHaveBeenCalledTimes(1);
        expect(onRotateEnd).toHaveBeenCalledWith(0);
        expect(onCommit).not.toHaveBeenCalled();

        handle.destroy();
    });

    it('fires onRotateStart exactly once per drag, before its first onRotate, so the host latches the pivot once', () => {
        const calls: string[] = [];
        onRotateStart.mockImplementation(() => {
            calls.push('start');
            return { x: 150, y: 150 };
        });
        onRotate.mockImplementation(() => calls.push('rotate'));
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        for (let drag = 0; drag < 2; drag++) {
            dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
            dispatchPointerEvent(button, 'pointermove', { clientX: 200, clientY: 200 });
            dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
            dispatchPointerEvent(button, 'pointerup', { clientX: 150, clientY: 250 });
        }

        expect(calls).toEqual([
            'start', 'rotate', 'rotate',
            'start', 'rotate', 'rotate',
        ]);

        handle.destroy();
    });

    it('fires onCommit once per completed drag, after the last onRotate and before onRotateEnd, because the host runs merge detection there', () => {
        const calls: string[] = [];
        onRotateStart.mockImplementation(() => {
            calls.push('start');
            return { x: 150, y: 150 };
        });
        onRotate.mockImplementation(() => calls.push('rotate'));
        onCommit.mockImplementation(() => calls.push('commit'));
        onRotateEnd.mockImplementation(() => calls.push('end'));
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        for (let drag = 0; drag < 2; drag++) {
            dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
            dispatchPointerEvent(button, 'pointermove', { clientX: 150, clientY: 250 });
            dispatchPointerEvent(button, 'pointerup', { clientX: 150, clientY: 250 });
        }

        expect(calls).toEqual([
            'start', 'rotate', 'commit', 'end',
            'start', 'rotate', 'commit', 'end',
        ]);

        handle.destroy();
    });

    it('calls onRotateEnd on pointerup (commit)', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointerup', { clientX: 250, clientY: 150 });

        expect(onRotateEnd).toHaveBeenCalledWith(0);

        handle.destroy();
    });

    it('calls onRotateEnd on pointercancel (no commit)', () => {
        const handle = makeHandle();
        handle.show();
        rotationFocus.setFocus(0);

        const button = container.querySelector('.rotate-handle')! as HTMLButtonElement;
        dispatchPointerEvent(button, 'pointerdown', { clientX: 250, clientY: 150 });
        dispatchPointerEvent(button, 'pointercancel', { clientX: 250, clientY: 150 });

        expect(onRotateEnd).toHaveBeenCalledWith(0);
        expect(onCommit).not.toHaveBeenCalled();

        handle.destroy();
    });
});

describe('rotate-handle icon', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('builds the icon for a later handle without parsing its source again', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const rotationFocus = new RotationFocus();
        const handle = createRotateHandle({
            container,
            rotationFocus,
            onRotate: () => {},
            onCommit: () => {},
            onRotateStart: () => null,
            onRotateEnd: () => {},
            getFocusedGroupScreenBounds: () => ({ left: 100, right: 200, top: 100, bottom: 200 }),
            getViewportSize: () => ({ width: 800, height: 600 }),
            getGroupRotationDegrees: () => 0,
            screenToWorld: (x, y) => ({ x, y }),
        });
        handle.show();
        rotationFocus.setFocus(0);
        const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');

        rotationFocus.setFocus(1);

        const buttons = container.querySelectorAll('.rotate-handle');
        expect(buttons.length).toBeGreaterThan(0);
        for (const button of buttons) expect(button.querySelector('svg')).not.toBeNull();
        expect(parse).not.toHaveBeenCalled();
        handle.destroy();
    });
});
