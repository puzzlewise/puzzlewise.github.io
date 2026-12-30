import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { WireTransform } from '../rooms/protocol.js';
import { FakeFrames } from '../test-helpers/fake-frames.js';
import { createGlide, type Glide } from './glide.js';
import { MOVE_INTERVAL_MS } from './move-throttle.js';

const HALF = MOVE_INTERVAL_MS / 2;

describe('createGlide', () => {
    let frames: FakeFrames;
    let shown: Map<number, WireTransform>;
    let render: Mock<() => void>;
    let glide: Glide;

    beforeEach(() => {
        frames = new FakeFrames();
        shown = new Map([[1, [1, 0, 0, 0]], [2, [2, 100, 100, 0]]]);
        render = vi.fn();
        glide = createGlide({
            now: frames.now,
            requestFrame: frames.requestFrame,
            read: (id) => shown.get(id),
            apply(id, x, y, rotation) {
                if (!shown.has(id)) return false;
                shown.set(id, [id, x, y, rotation]);
                return true;
            },
            render,
        });
    });

    it('is halfway after half the interval between moves, and there after all of it', () => {
        glide.to([1, 40, 80, 0]);
        expect(shown.get(1)).toEqual([1, 0, 0, 0]);

        frames.advance(HALF);
        expect(shown.get(1)).toEqual([1, 20, 40, 0]);

        frames.advance(HALF);
        expect(shown.get(1)).toEqual([1, 40, 80, 0]);
    });

    it('starts over from the shown transform when the target changes', () => {
        glide.to([1, 40, 0, 0]);
        frames.advance(HALF);

        glide.to([1, 20, 60, 0]);
        frames.advance(HALF);
        expect(shown.get(1)).toEqual([1, 20, 30, 0]);

        frames.advance(HALF);
        expect(shown.get(1)).toEqual([1, 20, 60, 0]);
    });

    it.each([
        [350, 10, 0],
        [10, 350, 0],
        [0, 270, 315],
    ])('turns from %d to %d the short way', (from, to, halfway) => {
        shown.set(1, [1, 0, 0, from]);
        glide.to([1, 0, 0, to]);

        frames.advance(HALF);
        expect((shown.get(1)![3] + 360) % 360).toBeCloseTo(halfway);

        frames.advance(HALF);
        expect(shown.get(1)![3]).toBe(to);
    });

    it('ends on exactly the target after an overlong frame', () => {
        shown.set(1, [1, 0.1, 0.2, 0.3]);
        glide.to([1, 1 / 3, 2 / 3, -725.7]);

        frames.advance(MOVE_INTERVAL_MS * 10);

        expect(shown.get(1)).toEqual([1, 1 / 3, 2 / 3, -725.7]);
    });

    it('asks for frames only while something moves', () => {
        expect(frames.size).toBe(0);

        glide.to([1, 40, 0, 0]);
        expect(frames.size).toBe(1);
        frames.advance(HALF);
        expect(frames.size).toBe(1);
        frames.advance(HALF);

        expect(frames.size).toBe(0);
    });

    it('renders once per frame for all groups together', () => {
        glide.to([1, 40, 0, 0]);
        glide.to([2, 0, 0, 0]);
        expect(frames.size).toBe(1);

        frames.advance(HALF);

        expect(shown.get(1)).toEqual([1, 20, 0, 0]);
        expect(shown.get(2)).toEqual([2, 50, 50, 0]);
        expect(render).toHaveBeenCalledOnce();
    });

    it('snaps a group to its target at once and leaves the others gliding', () => {
        glide.to([1, 40, 0, 0]);
        glide.to([2, 0, 0, 0]);

        glide.snap(1);
        expect(shown.get(1)).toEqual([1, 40, 0, 0]);
        shown.set(1, [1, 7, 7, 0]);
        frames.advance(HALF);

        expect(shown.get(1)).toEqual([1, 7, 7, 0]);
        expect(shown.get(2)).toEqual([2, 50, 50, 0]);
    });

    it('leaves a group that is not gliding where it is when told to snap it', () => {
        glide.snap(1);

        expect(shown.get(1)).toEqual([1, 0, 0, 0]);
    });

    it('leaves a dropped group where it is', () => {
        glide.to([1, 40, 0, 0]);
        frames.advance(HALF);

        glide.drop(1);
        frames.advance(HALF);

        expect(shown.get(1)).toEqual([1, 20, 0, 0]);
        expect(render).toHaveBeenCalledOnce();
        expect(frames.size).toBe(0);
    });

    it('forgets a group that is gone, without disturbing the others', () => {
        glide.to([1, 40, 0, 0]);
        glide.to([2, 0, 0, 0]);
        shown.delete(1);

        frames.advance(HALF);
        shown.set(1, [1, 7, 7, 0]);
        frames.advance(HALF);

        expect(shown.get(1)).toEqual([1, 7, 7, 0]);
        expect(shown.get(2)).toEqual([2, 0, 0, 0]);
    });

    it('ignores a target for a group that does not exist', () => {
        glide.to([9, 40, 0, 0]);

        expect(frames.size).toBe(0);
    });

    it('changes, renders and requests nothing after a stop', () => {
        glide.to([1, 40, 0, 0]);
        frames.advance(HALF);
        render.mockClear();

        glide.stop();
        frames.advance(HALF);

        expect(shown.get(1)).toEqual([1, 20, 0, 0]);
        expect(render).not.toHaveBeenCalled();
        expect(frames.size).toBe(0);
    });
});
