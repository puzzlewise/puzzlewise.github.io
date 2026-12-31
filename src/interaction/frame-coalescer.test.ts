import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFrameBatch, createFrameCoalescer } from './frame-coalescer.js';

describe('createFrameCoalescer', () => {
    let frames: Map<number, FrameRequestCallback>;

    function runFrame(): void {
        const due = [...frames.values()];
        frames.clear();
        for (const cb of due) cb(0);
    }

    beforeEach(() => {
        frames = new Map();
        let nextId = 1;
        vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => {
            frames.set(nextId, cb);
            return nextId++;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('runs once on the next frame however often it was scheduled', () => {
        const run = vi.fn();
        const frame = createFrameCoalescer(run);

        frame.schedule();
        frame.schedule();
        frame.schedule();

        expect(run).not.toHaveBeenCalled();
        runFrame();
        expect(run).toHaveBeenCalledOnce();
        runFrame();
        expect(run).toHaveBeenCalledOnce();
    });

    it('schedules again after a frame has run', () => {
        const run = vi.fn();
        const frame = createFrameCoalescer(run);

        frame.schedule();
        runFrame();
        frame.schedule();
        runFrame();

        expect(run).toHaveBeenCalledTimes(2);
    });

    it('flush runs a pending call now instead of on the frame', () => {
        const run = vi.fn();
        const frame = createFrameCoalescer(run);

        frame.schedule();
        frame.flush();
        expect(run).toHaveBeenCalledOnce();

        runFrame();
        expect(run).toHaveBeenCalledOnce();
    });

    it('flush does nothing when nothing is pending', () => {
        const run = vi.fn();

        createFrameCoalescer(run).flush();

        expect(run).not.toHaveBeenCalled();
    });

    it('cancel drops a pending call', () => {
        const run = vi.fn();
        const frame = createFrameCoalescer(run);

        frame.schedule();
        frame.cancel();
        runFrame();
        frame.flush();

        expect(run).not.toHaveBeenCalled();
    });
});

describe('createFrameBatch', () => {
    let frames: Map<number, FrameRequestCallback>;

    function runFrame(): void {
        const due = [...frames.values()];
        frames.clear();
        for (const cb of due) cb(0);
    }

    beforeEach(() => {
        frames = new Map();
        let nextId = 1;
        vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => {
            frames.set(nextId, cb);
            return nextId++;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('runs everything asked for before a frame inside one frame callback', () => {
        const requestFrame = createFrameBatch();
        const ran: string[] = [];

        requestFrame(() => ran.push('a'));
        requestFrame(() => ran.push('b'));

        expect(frames.size).toBe(1);
        runFrame();
        expect(ran).toEqual(['a', 'b']);
    });

    it('runs each request once', () => {
        const requestFrame = createFrameBatch();
        const run = vi.fn();

        requestFrame(run);
        runFrame();
        runFrame();

        expect(run).toHaveBeenCalledOnce();
    });

    it('leaves a request made during a frame for the next one', () => {
        const requestFrame = createFrameBatch();
        const later = vi.fn();

        requestFrame(() => { requestFrame(later); });
        runFrame();

        expect(later).not.toHaveBeenCalled();
        runFrame();
        expect(later).toHaveBeenCalledOnce();
    });

    it('does not run a request that was taken back', () => {
        const requestFrame = createFrameBatch();
        const kept = vi.fn();
        const dropped = vi.fn();

        requestFrame(kept);
        requestFrame(dropped)();
        runFrame();

        expect(kept).toHaveBeenCalledOnce();
        expect(dropped).not.toHaveBeenCalled();
    });

    it('does not run a request that an earlier one in the same frame took back', () => {
        const requestFrame = createFrameBatch();
        const dropped = vi.fn();
        let takeBack = (): void => {};

        requestFrame(() => takeBack());
        takeBack = requestFrame(dropped);
        runFrame();

        expect(dropped).not.toHaveBeenCalled();
    });

    it('runs the rest on the next frame when one request throws', () => {
        const requestFrame = createFrameBatch();
        const later = vi.fn();

        requestFrame(() => { throw new Error('boom'); });
        requestFrame(later);

        expect(runFrame).toThrow('boom');
        expect(later).not.toHaveBeenCalled();
        runFrame();
        expect(later).toHaveBeenCalledOnce();
    });

    it('asks for no frame once every request was taken back', () => {
        const requestFrame = createFrameBatch();

        requestFrame(() => {})();

        expect(frames.size).toBe(0);
    });

    it('lets a coalescer share its frame with another request', () => {
        const requestFrame = createFrameBatch();
        const ran: string[] = [];
        const drag = createFrameCoalescer(() => ran.push('drag'), requestFrame);

        requestFrame(() => ran.push('glide'));
        drag.schedule();
        drag.schedule();

        expect(frames.size).toBe(1);
        runFrame();
        expect(ran).toEqual(['glide', 'drag']);
    });
});
