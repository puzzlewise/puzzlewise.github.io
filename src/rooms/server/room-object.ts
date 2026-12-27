import { DurableObject, type DurableObjectState, type HibernatableSocket } from 'cloudflare:workers';
import { PING, PONG, type CreateRequest, type RoomInvite } from '../protocol.js';
import { matchRoute } from './request-rules.js';
import { RoomCore, type RoomSocket, type SocketState } from './room-core.js';
import { errorText, writeLog } from './room-log.js';

declare const WebSocketPair: new () => { 0: WebSocket; 1: HibernatableSocket };
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown;

const OPEN = 1;

function quietly(action: () => void): void {
    try {
        action();
    } catch {
        return;
    }
}

function wrap(ctx: DurableObjectState, socket: HibernatableSocket): RoomSocket {
    return {
        state: () => (socket.deserializeAttachment() as SocketState | null | undefined) ?? null,
        setState: (state) => quietly(() => socket.serializeAttachment(state)),
        send: (text) => quietly(() => socket.send(text)),
        close: (code, reason) => quietly(() => socket.close(code, reason)),
        lastPingAt: () => ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? null,
    };
}

export class Room extends DurableObject {
    private readonly core: RoomCore;

    constructor(ctx: DurableObjectState, env: unknown) {
        super(ctx, env);
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
        this.core = new RoomCore({
            now: () => Date.now(),
            sockets: () =>
                ctx
                    .getWebSockets()
                    .filter((socket) => socket.readyState === OPEN)
                    .map((socket) => wrap(ctx, socket)),
            read: (key) => ctx.storage.kv.get(key),
            write: (key, value) => ctx.storage.kv.put(key, value),
            setAlarm: (at) => ctx.storage.setAlarm(at),
            deleteAll: () => ctx.storage.deleteAll(),
            log: writeLog,
        });
    }

    create(invite: RoomInvite, request: CreateRequest): Promise<boolean> {
        return this.core.create(invite, request);
    }

    async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url);
        const route = matchRoute(request.method, url.pathname);
        const invite: RoomInvite = {
            room: route?.kind === 'socket' ? route.room : '',
            key: url.searchParams.get('key') ?? '',
        };
        const pair = new WebSocketPair();
        const refusal = await this.core.connect(invite, () => {
            this.ctx.acceptWebSocket(pair[1]);

            return wrap(this.ctx, pair[1]);
        });
        if (refusal !== null) return Response.json({ refuse: refusal }, { status: 409 });

        return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }

    webSocketMessage(socket: HibernatableSocket, message: string | ArrayBuffer): void {
        this.core.message(wrap(this.ctx, socket), message);
    }

    webSocketClose(socket: HibernatableSocket, code: number): void {
        this.core.closed(wrap(this.ctx, socket), code);
        quietly(() => socket.close(1000, ''));
    }

    webSocketError(socket: HibernatableSocket, error: unknown): void {
        this.core.failed(wrap(this.ctx, socket), errorText(error));
    }

    alarm(): Promise<void> {
        return this.core.alarm();
    }
}
