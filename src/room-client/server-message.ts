import {
    MAX_DEFINITION_CHARS,
    MAX_MESSAGE_CHARS,
    MAX_PIECES,
    MAX_PLAYERS,
    isCoordinate,
    isId,
    type ServerMessage,
    type WireGroup,
    type WireHold,
    type WireMerge,
    type WireTransform,
} from '../rooms/protocol.js';

const DIGEST_PATTERN = /^[0-9a-f]{16}$/;

export function parseServerMessage(text: string): ServerMessage | null {
    if (text.length > MAX_MESSAGE_CHARS) return null;
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null) return null;
    const message = value as Record<string, unknown>;

    switch (message.t) {
        case 'definition':
            return parseDefinition(message);
        case 'snapshot':
            return parseSnapshot(message);
        case 'ack': {
            const skipped = parseList(message.skipped, parseTransform);

            return isCount(message.n, 1) && skipped ? { t: 'ack', n: message.n, skipped } : null;
        }
        case 'grab': {
            const groups = parseList(message.groups, parseId);
            const raised = parseList(message.raised, parseId);

            return isColor(message.by) && groups && raised ? { t: 'grab', by: message.by, groups, raised } : null;
        }
        case 'move': {
            const groups = parseList(message.groups, parseTransform);

            return groups && { t: 'move', groups };
        }
        case 'commit':
            return parseCommit(message);
        case 'joined':
            return isColor(message.color) ? { t: 'joined', color: message.color } : null;
        case 'left':
            return isColor(message.color) ? { t: 'left', color: message.color } : null;
        default:
            return null;
    }
}

function parseDefinition({ definition, digest }: Record<string, unknown>): ServerMessage | null {
    if (typeof definition !== 'string' || definition.length > MAX_DEFINITION_CHARS) return null;
    if (typeof digest !== 'string' || !DIGEST_PATTERN.test(digest)) return null;

    return { t: 'definition', definition, digest };
}

function parseSnapshot(message: Record<string, unknown>): ServerMessage | null {
    const { acked, you } = message;
    const groups = parseList(message.groups, parseGroup);
    const order = parseList(message.order, parseId);
    const holds = parseList(message.holds, parseHold);
    const players = parseList(message.players, parseColor);
    if (!isCount(acked, 0) || !groups || !order || !holds || !players) return null;
    if (!isColor(you) || !players.includes(you)) return null;

    return { t: 'snapshot', acked, groups, order, holds, players, you };
}

function parseCommit(message: Record<string, unknown>): ServerMessage | null {
    const { by } = message;
    const groups = parseList(message.groups, parseTransform);
    const merges = parseList(message.merges, parseMerge);
    const raised = parseList(message.raised, parseId);
    const released = parseList(message.released, parseId);
    if (!isColor(by) || !groups || !merges || !raised || !released) return null;

    return { t: 'commit', by, groups, merges, raised, released };
}

function parseList<T>(value: unknown, parseEntry: (entry: unknown) => T | null): T[] | null {
    if (!Array.isArray(value) || value.length > MAX_PIECES) return null;
    const entries: T[] = [];
    for (const entry of value as unknown[]) {
        const parsed = parseEntry(entry);
        if (parsed === null) return null;
        entries.push(parsed);
    }

    return entries;
}

function parseId(value: unknown): number | null {
    return isId(value) ? value : null;
}

function parseColor(value: unknown): number | null {
    return isColor(value) ? value : null;
}

function parseTransform(entry: unknown): WireTransform | null {
    if (!Array.isArray(entry) || entry.length !== 4) return null;
    const [id, x, y, rotation] = entry as unknown[];
    if (!isId(id) || !isCoordinate(x) || !isCoordinate(y) || !isCoordinate(rotation)) return null;

    return [id, x, y, rotation];
}

function parseGroup(entry: unknown): WireGroup | null {
    if (!Array.isArray(entry) || entry.length !== 5) return null;
    const [id, x, y, rotation, members] = entry as unknown[];
    const pieces = parseList(members, parseId);
    if (!isId(id) || !isCoordinate(x) || !isCoordinate(y) || !isCoordinate(rotation) || !pieces) return null;

    return [id, x, y, rotation, pieces];
}

function parseMerge(entry: unknown): WireMerge | null {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [from, into] = entry as unknown[];

    return isId(from) && isId(into) ? [from, into] : null;
}

function parseHold(entry: unknown): WireHold | null {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [group, color] = entry as unknown[];

    return isId(group) && isColor(color) ? [group, color] : null;
}

function isColor(value: unknown): value is number {
    return isId(value) && value < MAX_PLAYERS;
}

function isCount(value: unknown, least: number): value is number {
    return Number.isSafeInteger(value) && (value as number) >= least;
}
