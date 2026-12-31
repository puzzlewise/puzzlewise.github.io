import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    CLOSE_REASON,
    HOLDING_PING_INTERVAL_MS,
    PING,
    PING_INTERVAL_MS,
    PONG,
    PROTOCOL_VERSION,
} from '../rooms/protocol.js';
import { FakeSocket } from '../test-helpers/fake-socket.js';
import { FakeTimers } from '../test-helpers/fake-timers.js';
import { openRoomConnection, type ConnectionDeps } from './connection.js';

const invite = { room: '0123456789abcdef', key: '0123456789abcdef0123456789abcdef' };
const READY = JSON.stringify({ t: 'ready' });
const move = { t: 'move' as const, groups: [] };
const joined = { t: 'joined', color: 1 };

function setup(overrides: Partial<ConnectionDeps> = {}) {
    const socket = new FakeSocket();
    const timers = new FakeTimers();
    const urls: string[] = [];
    const onMessage = vi.fn();
    const onEnd = vi.fn();
    const connection = openRoomConnection({
        base: new URL('https://rooms.example.test:8443'),
        invite,
        onMessage,
        onEnd,
        createSocket: (url) => {
            urls.push(url);
            return socket as unknown as WebSocket;
        },
        timers,
        ...overrides,
    });
    const pings = () => socket.sent.filter((frame) => frame === PING).length;
    return { connection, socket, timers, urls, onMessage, onEnd, pings };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('openRoomConnection', () => {
    it.each([
        ['https://rooms.example.test:8443', 'wss://rooms.example.test:8443'],
        ['http://localhost:8787', 'ws://localhost:8787'],
    ])('connects from %s to the room socket', (base, origin) => {
        const { urls } = setup({ base: new URL(base) });

        expect(urls).toEqual([
            `${origin}/rooms/${invite.room}/socket?v=${PROTOCOL_VERSION}&key=${invite.key}`,
        ]);
    });

    it('sends nothing of its own on open', () => {
        const { socket } = setup();

        socket.open();

        expect(socket.sent).toEqual([]);
    });

    it('pings every ping interval', () => {
        const { socket, timers, pings } = setup();
        socket.open();

        timers.advance(PING_INTERVAL_MS - 1);
        expect(pings()).toBe(0);
        timers.advance(1);
        expect(pings()).toBe(1);
        timers.advance(PING_INTERVAL_MS);
        expect(pings()).toBe(2);
    });

    it('pings faster while holding, and slower again afterwards', () => {
        const { connection, socket, timers, pings } = setup();
        socket.open();

        connection.setHolding(true);
        timers.advance(HOLDING_PING_INTERVAL_MS);
        expect(pings()).toBe(1);
        timers.advance(HOLDING_PING_INTERVAL_MS);
        expect(pings()).toBe(2);

        connection.setHolding(false);
        timers.advance(PING_INTERVAL_MS - 1);
        expect(pings()).toBe(2);
        timers.advance(1);
        expect(pings()).toBe(3);
    });

    it('keeps pinging while holding changes faster than the ping interval', () => {
        const { connection, socket, timers, pings } = setup();
        socket.open();

        for (let i = 0; i < 20; i++) {
            connection.setHolding(i % 2 === 0);
            timers.advance(HOLDING_PING_INTERVAL_MS - 1);
        }

        expect(pings()).toBeGreaterThanOrEqual(5);
    });

    it('swallows pong frames', () => {
        const { socket, onMessage, onEnd } = setup();
        socket.open();

        socket.message(PONG);

        expect(onMessage).not.toHaveBeenCalled();
        expect(onEnd).not.toHaveBeenCalled();
    });

    it('delivers a parsed message', () => {
        const { socket, onMessage } = setup();
        socket.open();

        socket.message(JSON.stringify(joined));

        expect(onMessage).toHaveBeenCalledExactlyOnceWith(joined);
    });

    it.each([['not json'], [new ArrayBuffer(1)]])('ends as unreadable on an unparsable message (%s)', (data) => {
        const { socket, timers, onMessage, onEnd } = setup();
        socket.open();

        socket.message(data);

        expect(onEnd).toHaveBeenCalledExactlyOnceWith('unreadable');
        expect(onMessage).not.toHaveBeenCalled();
        expect(socket.closed).toBe(true);
        expect(timers.size).toBe(0);
    });

    it.each(Object.entries(CLOSE_REASON))('maps close code %s to %s', (code, reason) => {
        const { socket, timers, onEnd } = setup();
        socket.open();

        socket.closeWith(Number(code));

        expect(onEnd).toHaveBeenCalledExactlyOnceWith(reason);
        expect(timers.size).toBe(0);
    });

    it('maps any other close to lost, with its code', () => {
        const { socket, onEnd } = setup();

        socket.closeWith(1006);

        expect(onEnd).toHaveBeenCalledExactlyOnceWith('lost', 1006);
    });

    it('waits for the close that follows an error, so the close code is kept', () => {
        const { socket, onEnd } = setup();

        socket.fail();
        expect(onEnd).not.toHaveBeenCalled();
        socket.closeWith(1006);

        expect(onEnd).toHaveBeenCalledExactlyOnceWith('lost', 1006);
    });

    it('ends only once and delivers nothing afterwards', () => {
        const { connection, socket, onMessage, onEnd } = setup();
        socket.open();

        socket.message('not json');
        socket.closeWith(4404);
        socket.message(JSON.stringify(joined));
        connection.send(move);

        expect(onEnd).toHaveBeenCalledTimes(1);
        expect(onMessage).not.toHaveBeenCalled();
        expect(socket.sent).toEqual([]);
    });

    it('goes quiet after close()', () => {
        const { connection, socket, timers, onMessage, onEnd } = setup();
        socket.open();

        connection.close();
        connection.send(move);
        connection.setHolding(true);
        socket.message(JSON.stringify(joined));
        socket.closeWith(1000);
        socket.fail();
        timers.advance(PING_INTERVAL_MS * 3);

        expect(socket.closed).toBe(true);
        expect(socket.sent).toEqual([]);
        expect(onMessage).not.toHaveBeenCalled();
        expect(onEnd).not.toHaveBeenCalled();
        expect(timers.size).toBe(0);
    });

    it('sends nothing when closed before the socket opens', () => {
        const { connection, socket, timers } = setup();
        connection.send(move);

        connection.close();
        socket.open();

        expect(socket.sent).toEqual([]);
        expect(timers.size).toBe(0);
    });

    it('queues messages sent before open, and sends them in order', () => {
        const { connection, socket } = setup();

        connection.send({ t: 'ready' });
        connection.send(move);
        expect(socket.sent).toEqual([]);
        socket.open();
        connection.send({ t: 'ready' });

        expect(socket.sent).toEqual([READY, JSON.stringify(move), READY]);
    });

    it('ends as invalid when onMessage throws, naming the error in a deployed build too', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const failure = new Error('cannot apply');
        const { socket, onEnd } = setup({
            onMessage: () => {
                throw failure;
            },
        });
        socket.open();

        expect(() => socket.message(JSON.stringify(joined))).not.toThrow();

        expect(onEnd).toHaveBeenCalledExactlyOnceWith('invalid');
        expect(socket.closed).toBe(true);
        expect(warn).toHaveBeenCalledExactlyOnceWith('[rooms] failed: message (Error: cannot apply)');
    });

    it('does not throw when onEnd throws, and names the error', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { socket } = setup({
            onEnd: () => {
                throw new Error('cannot leave');
            },
        });

        expect(() => socket.closeWith(1006)).not.toThrow();

        expect(warn).toHaveBeenCalledExactlyOnceWith('[rooms] failed: leave (Error: cannot leave)');
    });

    it('ends as lost, after returning, when the socket cannot be created', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { connection, timers, onEnd } = setup({
            createSocket: (url) => {
                throw new SyntaxError(`bad socket url ${url}`);
            },
        });
        expect(onEnd).not.toHaveBeenCalled();
        connection.send(move);

        timers.advance(0);

        expect(onEnd).toHaveBeenCalledExactlyOnceWith('lost');
        expect(warn).not.toHaveBeenCalled();
    });

    it('uses a WebSocket and the global timers by default', () => {
        vi.useFakeTimers();
        const sockets: FakeSocket[] = [];
        vi.stubGlobal(
            'WebSocket',
            class extends FakeSocket {
                constructor() {
                    super();
                    sockets.push(this);
                }
            },
        );
        openRoomConnection({
            base: new URL('https://rooms.example.test'),
            invite,
            onMessage: () => {},
            onEnd: () => {},
        });

        sockets[0]!.open();
        vi.advanceTimersByTime(PING_INTERVAL_MS);

        expect(sockets[0]!.sent).toEqual([PING]);
    });
});
