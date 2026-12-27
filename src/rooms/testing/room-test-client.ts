import {
    PING,
    PONG,
    PROTOCOL_VERSION,
    type ClientMessage,
    type RoomInvite,
    type ServerMessage,
} from '../protocol.js';

const DEFAULT_ORIGIN = 'http://localhost:5173';
const NEXT_TIMEOUT_MS = 3_000;

export interface TestClient {
    next(): Promise<ServerMessage>;
    send(message: ClientMessage): void;
    sendRaw(frame: string | ArrayBuffer): void;
    ping(): Promise<void>;
    closed(): Promise<{ code: number; reason: string }>;
    close(): void;
}

type SocketWithHeaders = new (url: URL, options: { headers: Record<string, string> }) => WebSocket;

export function createRoom(
    base: URL,
    body: unknown,
    options: { origin?: string | null; address?: string } = {},
): Promise<Response> {
    const headers: Record<string, string> = { 'content-type': 'text/plain' };
    const origin = options.origin === undefined ? DEFAULT_ORIGIN : options.origin;
    if (origin !== null) headers.Origin = origin;
    if (options.address !== undefined) headers['CF-Connecting-IP'] = options.address;

    return fetch(new URL('/rooms', base), {
        method: 'POST',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
}

export function openClient(
    base: URL,
    invite: RoomInvite,
    options: { origin?: string; version?: number } = {},
): Promise<TestClient> {
    const url = new URL(`/rooms/${invite.room}/socket`, base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('v', String(options.version ?? PROTOCOL_VERSION));
    url.searchParams.set('key', invite.key);
    const socket = new (WebSocket as unknown as SocketWithHeaders)(url, {
        headers: { Origin: options.origin ?? DEFAULT_ORIGIN },
    });

    const inbox: ServerMessage[] = [];
    const waiting: ((message: ServerMessage) => void)[] = [];
    const pongs: (() => void)[] = [];
    const endings: ((end: { code: number; reason: string }) => void)[] = [];
    let end: { code: number; reason: string } | null = null;

    socket.addEventListener('message', (event: MessageEvent) => {
        if (event.data === PONG) {
            pongs.shift()?.();

            return;
        }
        const message = JSON.parse(event.data as string) as ServerMessage;
        const waiter = waiting.shift();
        if (waiter) waiter(message);
        else inbox.push(message);
    });
    socket.addEventListener('close', (event: CloseEvent) => {
        end = { code: event.code, reason: event.reason };
        for (const resolve of endings.splice(0)) resolve(end);
    });

    const client: TestClient = {
        next: () => {
            const ready = inbox.shift();
            if (ready) return Promise.resolve(ready);

            return new Promise((resolve, reject) => {
                const waiter = (message: ServerMessage): void => {
                    clearTimeout(timer);
                    resolve(message);
                };
                const timer = setTimeout(() => {
                    waiting.splice(waiting.indexOf(waiter), 1);
                    reject(new Error(`no message within ${NEXT_TIMEOUT_MS} ms`));
                }, NEXT_TIMEOUT_MS);
                waiting.push(waiter);
            });
        },
        send: (message) => socket.send(JSON.stringify(message)),
        sendRaw: (frame) => socket.send(frame),
        ping: () =>
            new Promise((resolve) => {
                pongs.push(resolve);
                socket.send(PING);
            }),
        closed: () => (end ? Promise.resolve(end) : new Promise((resolve) => endings.push(resolve))),
        close: () => socket.close(),
    };

    return new Promise((resolve, reject) => {
        socket.addEventListener('open', () => resolve(client));
        socket.addEventListener('error', () => reject(new Error('the socket failed before opening')));
    });
}

export async function joinRoom(
    base: URL,
    invite: RoomInvite,
): Promise<{
    client: TestClient;
    definition: Extract<ServerMessage, { t: 'definition' }>;
    snapshot: Extract<ServerMessage, { t: 'snapshot' }>;
}> {
    const client = await openClient(base, invite);
    const definition = await client.next();
    if (definition.t !== 'definition') throw new Error(`expected a definition, got ${definition.t}`);
    client.send({ t: 'ready' });
    const snapshot = await client.next();
    if (snapshot.t !== 'snapshot') throw new Error(`expected a snapshot, got ${snapshot.t}`);

    return { client, definition, snapshot };
}
