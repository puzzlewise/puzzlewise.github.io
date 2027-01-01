import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { reportRoom } from './room-report.js';

describe('reportRoom', () => {
    let warn: MockInstance<typeof console.warn>;

    function reported(): unknown[][] {
        return warn.mock.calls;
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function listen(): void {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    }

    it('writes one console line, also in a deployed build', () => {
        listen();

        reportRoom('closed', 'lost');

        expect(reported()).toEqual([['[rooms] closed: lost']]);
    });

    it('names the error behind a failure', () => {
        listen();

        reportRoom('closed', 'error', new TypeError('x is undefined'));

        expect(reported()).toEqual([['[rooms] closed: error (TypeError: x is undefined)']]);
    });

    it('names the close code of a lost connection', () => {
        listen();

        reportRoom('closed', 'lost', 1006);

        expect(reported()).toEqual([['[rooms] closed: lost (code 1006)']]);
    });

    it('names the step that threw and the error', () => {
        listen();

        reportRoom('failed', 'boot', new RangeError('out of range'));

        expect(reported()).toEqual([['[rooms] failed: boot (RangeError: out of range)']]);
    });

    it('names the status a room was refused with', () => {
        listen();

        reportRoom('failed', 'create', 503);

        expect(reported()).toEqual([['[rooms] failed: create (code 503)']]);
    });

    it('keeps an address in the error out of the line', () => {
        listen();

        reportRoom('closed', 'error', new Error(`could not reach wss://rooms.example/rooms/0123/socket?key=${'ab'.repeat(16)}`));

        expect(reported()).toEqual([['[rooms] closed: error (Error: could not reach <url>)']]);
    });
});
