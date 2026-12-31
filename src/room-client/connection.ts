import { reportRoom, type RoomEnd } from '../app/room-report.js';
import {
    HOLDING_PING_INTERVAL_MS,
    PING,
    PING_INTERVAL_MS,
    PONG,
    PROTOCOL_VERSION,
    type ClientMessage,
    type CloseCode,
    type RoomInvite,
    type ServerMessage,
} from '../rooms/protocol.js';
import { parseServerMessage } from './server-message.js';

export type { RoomEnd };

const END_OF_CLOSE: Readonly<Record<CloseCode, RoomEnd>> = {
    4400: 'invalid',
    4404: 'gone',
    4408: 'timeout',
    4409: 'full',
    4426: 'update',
    4429: 'too-fast',
    4503: 'closed-today',
};

export interface RoomConnection {
    send(message: ClientMessage): void;
    setHolding(holding: boolean): void;
    close(): void;
}

export interface Timers {
    set(fn: () => void, ms: number): unknown;
    clear(handle: unknown): void;
}

export interface ConnectionDeps {
    base: URL;
    invite: RoomInvite;
    onMessage(message: ServerMessage): void;
    onEnd(end: RoomEnd, closeCode?: number): void;
    createSocket?: (url: string) => WebSocket;
    timers?: Timers;
}

export const DEFAULT_TIMERS: Timers = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function openRoomConnection({
    base,
    invite,
    onMessage,
    onEnd,
    createSocket = (url) => new WebSocket(url),
    timers = DEFAULT_TIMERS,
}: ConnectionDeps): RoomConnection {
    let socket: WebSocket | null = null;
    let open = false;
    let done = false;
    let holding = false;
    let sinceLastPing = 0;
    let timer: unknown;
    const queue: string[] = [];

    function tick(): void {
        timer = timers.set(() => {
            sinceLastPing += HOLDING_PING_INTERVAL_MS;
            if (holding || sinceLastPing >= PING_INTERVAL_MS) {
                socket?.send(PING);
                sinceLastPing = 0;
            }
            tick();
        }, HOLDING_PING_INTERVAL_MS);
    }

    function close(): void {
        done = true;
        timers.clear(timer);
        socket?.close();
    }

    function end(...reason: [RoomEnd, closeCode?: number]): void {
        if (done) return;
        close();
        try {
            onEnd(...reason);
        } catch (error) {
            reportRoom('failed', 'leave', error);
        }
    }

    function receive(data: unknown): void {
        if (done || data === PONG) return;
        const message = typeof data === 'string' ? parseServerMessage(data) : null;
        if (!message) {
            end('unreadable');
            return;
        }
        try {
            onMessage(message);
        } catch (error) {
            reportRoom('failed', 'message', error);
            end('invalid');
        }
    }

    function listen(target: WebSocket): void {
        target.addEventListener('open', () => {
            if (done) return;
            open = true;
            for (const frame of queue.splice(0)) target.send(frame);
            tick();
        });
        target.addEventListener('message', (event) => receive(event.data));
        target.addEventListener('close', ({ code }) => {
            if (code in END_OF_CLOSE) end(END_OF_CLOSE[code as CloseCode]);
            else end('lost', code);
        });
    }

    const url = new URL(`/rooms/${invite.room}/socket`, base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('v', String(PROTOCOL_VERSION));
    url.searchParams.set('key', invite.key);

    try {
        socket = createSocket(url.href);
        listen(socket);
    } catch {
        timer = timers.set(() => end('lost'), 0);
    }

    return {
        send(message) {
            if (done) return;
            const frame = JSON.stringify(message);
            if (open) socket?.send(frame);
            else queue.push(frame);
        },
        setHolding(value) {
            holding = value;
        },
        close,
    };
}
