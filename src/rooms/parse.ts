import { indexMates, parseMateGraph } from './mate-graph.js';
import {
    MAX_DEFINITION_CHARS,
    MAX_MESSAGE_CHARS,
    MAX_PIECES,
    PROTOCOL_VERSION,
    isCoordinate,
    isId,
    type ClientMessage,
    type CreateRequest,
    type WireMerge,
    type WireTransform,
} from './protocol.js';
import { parseTable, tableToWire } from './room-table.js';

function parseJsonObject(text: string): Record<string, unknown> | null {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

    return value as Record<string, unknown>;
}

function isCount(value: unknown): value is number {
    return Number.isSafeInteger(value) && (value as number) >= 1;
}

function parseList<T>(value: unknown, least: number, parseEntry: (entry: unknown) => T | null): T[] | null {
    if (!Array.isArray(value) || value.length < least || value.length > MAX_PIECES) return null;
    const entries: T[] = [];
    for (const entry of value as unknown[]) {
        const parsed = parseEntry(entry);
        if (parsed === null) return null;
        entries.push(parsed);
    }

    return entries;
}

function parseIds(value: unknown, least: number): number[] | null {
    const seen = new Set<number>();

    return parseList(value, least, (entry) => {
        if (!isId(entry) || seen.has(entry)) return null;
        seen.add(entry);

        return entry;
    });
}

function parseTransforms(value: unknown, least: number): WireTransform[] | null {
    const seen = new Set<number>();

    return parseList(value, least, (entry): WireTransform | null => {
        if (!Array.isArray(entry) || entry.length !== 4) return null;
        const [id, x, y, rotation] = entry as unknown[];
        if (!isId(id) || seen.has(id)) return null;
        if (!isCoordinate(x) || !isCoordinate(y) || !isCoordinate(rotation)) return null;
        seen.add(id);

        return [id, x, y, rotation];
    });
}

function parseMerges(value: unknown): WireMerge[] | null {
    return parseList(value, 0, (entry): WireMerge | null => {
        if (!Array.isArray(entry) || entry.length !== 2) return null;
        const [from, into] = entry as unknown[];
        if (!isId(from) || !isId(into) || from === into) return null;

        return [from, into];
    });
}

export function parseClientMessage(text: string): ClientMessage | null {
    if (text.length > MAX_MESSAGE_CHARS) return null;
    const message = parseJsonObject(text);
    if (!message) return null;

    if (message.t === 'ready') return { t: 'ready' };

    if (message.t === 'grab') {
        const groups = parseIds(message.groups, 1);
        const raised = parseIds(message.raised, 0);
        if (!isCount(message.n) || !groups || !raised) return null;

        return { t: 'grab', n: message.n, groups, raised };
    }

    if (message.t === 'move') {
        const groups = parseTransforms(message.groups, 1);

        return groups && { t: 'move', groups };
    }

    if (message.t === 'commit') {
        const groups = parseTransforms(message.groups, 0);
        const merges = parseMerges(message.merges);
        const raised = parseIds(message.raised, 0);
        if (!isCount(message.n) || !groups || !merges || !raised) return null;

        return { t: 'commit', n: message.n, groups, merges, raised };
    }

    return null;
}

export type CreateParse =
    | { ok: true; request: CreateRequest }
    | { ok: false; error: 'update' | 'too-large' }
    | { ok: false; error: 'invalid'; detail: InvalidCreatePart };

export type InvalidCreatePart = 'body' | 'definition' | 'mates' | 'table';

export function parseCreateRequest(text: string): CreateParse {
    const body = parseJsonObject(text);
    if (!body || typeof body.v !== 'number') return invalid('body');
    if (body.v !== PROTOCOL_VERSION) return { ok: false, error: 'update' };

    const definition = body.definition;
    if (typeof definition !== 'string' || definition === '') return invalid('definition');
    if (definition.length > MAX_DEFINITION_CHARS) return { ok: false, error: 'too-large' };

    const mates = parseMateGraph(body.mates);
    if (!mates) return invalid('mates');
    const table = parseTable(body.groups, body.order, indexMates(mates));
    if (!table) return invalid('table');

    return { ok: true, request: { v: PROTOCOL_VERSION, definition, mates, ...tableToWire(table) } };
}

function invalid(detail: InvalidCreatePart): CreateParse {
    return { ok: false, error: 'invalid', detail };
}
