import { parseCreateRequest } from '../parse.js';
import {
    CLOSE,
    CLOSE_REASON,
    MAX_CREATE_BYTES,
    PROTOCOL_VERSION,
    ROOM_KEY_PATTERN,
    type CloseCode,
    type CreateRequest,
    type RoomError,
    type RoomInvite,
} from '../protocol.js';
import { RoomBudget } from './budget-object.js';
import { isAllowedOrigin, matchRoute } from './request-rules.js';
import type { SpendKind, SpendResult } from './room-budget.js';
import type { RoomLogLine } from './room-core.js';
import { errorText, writeLog } from './room-log.js';
import { Room } from './room-object.js';

export { Room, RoomBudget };

declare const WebSocketPair: new () => {
    0: WebSocket;
    1: { accept(): void; close(code: number, reason: string): void };
};

interface ObjectNamespace<Stub> {
    jurisdiction(name: string): ObjectNamespace<Stub>;
    idFromName(name: string): unknown;
    get(id: unknown): Stub;
}

interface RoomStub {
    create(invite: RoomInvite, request: CreateRequest): Promise<boolean>;
    fetch(request: Request): Promise<Response>;
}

interface BudgetStub {
    spend(kind: SpendKind, address: string | null): Promise<SpendResult>;
}

interface Env {
    ROOMS: ObjectNamespace<RoomStub>;
    BUDGET: ObjectNamespace<BudgetStub>;
    ROOM_JURISDICTION: string;
}

interface RefusalCause {
    thrown?: unknown;
    detail?: string;
}

const ERROR_STATUS: Readonly<Record<RoomError, number>> = {
    origin: 403,
    invalid: 400,
    update: 426,
    'too-large': 413,
    'too-many': 429,
    'closed-today': 503,
    'not-found': 404,
    exists: 409,
};

function objectOf<Stub>(env: Env, namespace: ObjectNamespace<Stub>, name: string): Stub {
    const placed = env.ROOM_JURISDICTION === 'none' ? namespace : namespace.jurisdiction('eu');

    return placed.get(placed.idFromName(name));
}

function spend(env: Env, kind: SpendKind, request: Request): Promise<SpendResult> {
    return objectOf(env, env.BUDGET, 'global').spend(kind, request.headers.get('CF-Connecting-IP'));
}

function logRefusal(reason: string, room: string | null, cause: RefusalCause = {}): void {
    const line: RoomLogLine = { event: 'refuse', reason };
    if (room !== null) line.room = room;
    if (cause.detail !== undefined) line.detail = cause.detail;
    if (cause.thrown !== undefined) line.error = errorText(cause.thrown);
    writeLog(line);
}

function json(body: unknown, status: number, origin: string | null): Response {
    const headers: Record<string, string> = {
        vary: 'Origin',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
    };
    if (origin !== null && isAllowedOrigin(origin)) headers['access-control-allow-origin'] = origin;

    return Response.json(body, { status, headers });
}

function errorResponse(error: RoomError, origin: string | null): Response {
    return json({ error }, ERROR_STATUS[error], origin);
}

function refusalSocket(code: CloseCode): Response {
    const pair = new WebSocketPair();
    pair[1].accept();
    pair[1].close(code, CLOSE_REASON[code]);

    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
}

function isCloseCode(value: unknown): value is CloseCode {
    return typeof value === 'number' && Object.hasOwn(CLOSE_REASON, value);
}

function randomHex(bytes: number): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
        byte.toString(16).padStart(2, '0'),
    ).join('');
}

async function readLimited(request: Request): Promise<string | null> {
    if (!request.body) return '';
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_CREATE_BYTES) {
            await reader.cancel();

            return null;
        }
        text += decoder.decode(value, { stream: true });
    }

    return text + decoder.decode();
}

async function createRoom(request: Request, env: Env, origin: string | null): Promise<Response> {
    const refuse = (error: RoomError, cause?: RefusalCause): Response => {
        logRefusal(error, null, cause);

        return errorResponse(error, origin);
    };

    const text = await readLimited(request);
    if (text === null) return refuse('too-large');
    const parsed = parseCreateRequest(text);
    if (!parsed.ok) return refuse(parsed.error, parsed.error === 'invalid' ? { detail: parsed.detail } : {});

    try {
        const spent = await spend(env, 'create', request);
        if (spent === 'creates-closed-today') return refuse('closed-today', { detail: 'create-allowance' });
        if (spent !== 'ok') return refuse(spent);

        const invite: RoomInvite = { room: randomHex(8), key: randomHex(16) };
        const created = await objectOf(env, env.ROOMS, invite.room).create(invite, parsed.request);

        return created ? json(invite, 201, origin) : errorResponse('exists', origin);
    } catch (thrown) {
        return refuse('closed-today', { thrown });
    }
}

async function openSocket(
    request: Request,
    env: Env,
    url: URL,
    room: string,
    origin: string | null,
): Promise<Response> {
    const refuse = (reason: string, code: CloseCode, thrown?: unknown): Response => {
        logRefusal(reason, room, { thrown });

        return refusalSocket(code);
    };

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        logRefusal('invalid', room);

        return errorResponse('invalid', origin);
    }
    if (url.searchParams.get('v') !== String(PROTOCOL_VERSION)) return refuse('update', CLOSE.update);
    if (!ROOM_KEY_PATTERN.test(url.searchParams.get('key') ?? '')) return refuse('key', CLOSE.gone);

    try {
        if ((await spend(env, 'connect', request)) !== 'ok') return refuse('closed-today', CLOSE.closedToday);

        const response = await objectOf(env, env.ROOMS, room).fetch(request);
        if (response.status === 101) return response;

        const answer = (await response.json()) as { refuse?: unknown };
        if (!isCloseCode(answer.refuse)) throw new Error('the room answered without a refusal code');

        return refusalSocket(answer.refuse);
    } catch (thrown) {
        return refuse('closed-today', CLOSE.closedToday, thrown);
    }
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin');
        const route = matchRoute(request.method, url.pathname);
        if (!route) return errorResponse('not-found', origin);

        if (!isAllowedOrigin(origin)) {
            logRefusal('origin', route.kind === 'socket' ? route.room : null);

            return errorResponse('origin', origin);
        }

        return route.kind === 'create'
            ? createRoom(request, env, origin)
            : openSocket(request, env, url, route.room, origin);
    },
};
