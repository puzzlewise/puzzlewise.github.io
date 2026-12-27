export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 8;
export const MAX_PIECES = 512;
export const MAX_ID = 1_000_000;
export const COORDINATE_BOUND = 1_000_000;
export const MAX_DEFINITION_CHARS = 16_384;
export const MAX_CREATE_BYTES = 131_072;
export const MAX_MESSAGE_CHARS = 65_536;
export const ROOM_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const STALE_HOLD_MS = 15_000;
export const DEAD_CONNECTION_MS = 30_000;
export const RATE_WINDOW_MS = 2_000;
export const RATE_LIMIT = 60;
export const PING = 'ping';
export const PONG = 'pong';
export const PING_INTERVAL_MS = 10_000;
export const HOLDING_PING_INTERVAL_MS = 5_000;
export const ROOM_ID_PATTERN = /^[0-9a-f]{16}$/;
export const ROOM_KEY_PATTERN = /^[0-9a-f]{32}$/;

export const CLOSE = {
    invalid: 4400,
    gone: 4404,
    timeout: 4408,
    full: 4409,
    update: 4426,
    tooFast: 4429,
    closedToday: 4503,
} as const;

export type CloseCode = (typeof CLOSE)[keyof typeof CLOSE];

export const CLOSE_REASON: Readonly<Record<CloseCode, string>> = {
    4400: 'invalid',
    4404: 'gone',
    4408: 'timeout',
    4409: 'full',
    4426: 'update',
    4429: 'too-fast',
    4503: 'closed-today',
};

export type RoomError =
    | 'origin'
    | 'invalid'
    | 'update'
    | 'too-large'
    | 'too-many'
    | 'closed-today'
    | 'not-found'
    | 'exists';

export type WireTransform = [id: number, x: number, y: number, rotation: number];
export type WireGroup = [id: number, x: number, y: number, rotation: number, pieces: number[]];
export type WireMerge = [from: number, into: number];
export type WireHold = [group: number, color: number];
export type MateGraph = [piece: number, mates: number[]][];

export interface CreateRequest {
    v: number;
    definition: string;
    mates: MateGraph;
    groups: WireGroup[];
    order: number[];
}

export interface RoomInvite {
    room: string;
    key: string;
}

export type ClientMessage =
    | { t: 'ready' }
    | { t: 'grab'; n: number; groups: number[]; raised: number[] }
    | { t: 'move'; groups: WireTransform[] }
    | { t: 'commit'; n: number; groups: WireTransform[]; merges: WireMerge[]; raised: number[] };

export type GrabMessage = Extract<ClientMessage, { t: 'grab' }>;
export type MoveMessage = Extract<ClientMessage, { t: 'move' }>;
export type CommitMessage = Extract<ClientMessage, { t: 'commit' }>;

export type ServerMessage =
    | { t: 'definition'; definition: string; digest: string }
    | {
        t: 'snapshot';
        acked: number;
        groups: WireGroup[];
        order: number[];
        holds: WireHold[];
        players: number[];
        you: number;
    }
    | { t: 'ack'; n: number; skipped: WireTransform[] }
    | { t: 'grab'; by: number; groups: number[]; raised: number[] }
    | { t: 'move'; groups: WireTransform[] }
    | {
        t: 'commit';
        by: number;
        groups: WireTransform[];
        merges: WireMerge[];
        raised: number[];
        released: number[];
    }
    | { t: 'joined'; color: number }
    | { t: 'left'; color: number };

export function isId(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_ID;
}

export function isCoordinate(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= COORDINATE_BOUND;
}
