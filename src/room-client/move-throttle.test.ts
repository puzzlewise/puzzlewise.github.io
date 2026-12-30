import { beforeEach, describe, expect, it } from 'vitest';
import { FakeTimers } from '../test-helpers/fake-timers.js';
import { RATE_LIMIT, RATE_WINDOW_MS } from '../rooms/protocol.js';
import { createMoveThrottle, MOVE_INTERVAL_MS, type MoveThrottle } from './move-throttle.js';

describe('createMoveThrottle', () => {
    let timers: FakeTimers;
    let sent: number[][];
    let throttle: MoveThrottle;

    beforeEach(() => {
        timers = new FakeTimers();
        sent = [];
        throttle = createMoveThrottle((ids) => sent.push([...ids]), timers);
    });

    it('sends the first move at once', () => {
        throttle.add([1, 2]);

        expect(sent).toEqual([[1, 2]]);
    });

    it('gathers the moves of an interval into one', () => {
        throttle.add([1]);
        throttle.add([1]);
        throttle.add([2]);
        timers.advance(MOVE_INTERVAL_MS - 1);
        expect(sent).toEqual([[1]]);

        timers.advance(1);

        expect(sent).toEqual([[1], [1, 2]]);
    });

    it('keeps the interval after a delayed move', () => {
        throttle.add([1]);
        throttle.add([1]);
        timers.advance(MOVE_INTERVAL_MS);
        throttle.add([1]);
        expect(sent).toHaveLength(2);

        timers.advance(MOVE_INTERVAL_MS);

        expect(sent).toHaveLength(3);
    });

    it('goes quiet when nothing moves, and then sends at once again', () => {
        throttle.add([1]);
        timers.advance(MOVE_INTERVAL_MS);
        expect(timers.size).toBe(0);

        throttle.add([1]);

        expect(sent).toEqual([[1], [1]]);
    });

    it('flushes the waiting groups except the ones named', () => {
        throttle.add([1]);
        throttle.add([1, 2]);

        throttle.flushExcept([1]);
        timers.advance(MOVE_INTERVAL_MS);

        expect(sent).toEqual([[1], [2]]);
    });

    it('flushes nothing when every waiting group is named', () => {
        throttle.add([1]);
        throttle.add([1]);

        throttle.flushExcept([1]);

        expect(sent).toEqual([[1]]);
    });

    it('sends the waiting groups except the dropped ones, at the usual time', () => {
        throttle.add([1]);
        throttle.add([1, 2]);

        throttle.drop([1]);
        expect(sent).toEqual([[1]]);
        timers.advance(MOVE_INTERVAL_MS);

        expect(sent).toEqual([[1], [2]]);
    });

    it('sends nothing after a stop', () => {
        throttle.add([1]);
        throttle.add([1]);

        throttle.stop();
        timers.advance(MOVE_INTERVAL_MS);

        expect(sent).toEqual([[1]]);
        expect(timers.size).toBe(0);
    });
});

describe('MOVE_INTERVAL_MS', () => {
    it('keeps a steady drag within half of what the server allows', () => {
        expect(RATE_WINDOW_MS / MOVE_INTERVAL_MS).toBeLessThanOrEqual(RATE_LIMIT / 2);
    });
});
