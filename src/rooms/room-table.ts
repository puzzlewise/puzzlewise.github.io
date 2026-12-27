import type { MateIndex } from './mate-graph.js';
import { MAX_PIECES, isCoordinate, isId, type WireGroup, type WireTransform } from './protocol.js';

export interface RoomGroup {
    id: number;
    x: number;
    y: number;
    rotation: number;
    pieces: number[];
}

export interface RoomTable {
    groups: Map<number, RoomGroup>;
    order: number[];
}

function parseGroup(entry: unknown): RoomGroup | null {
    if (!Array.isArray(entry) || entry.length !== 5) return null;
    const [id, x, y, rotation, pieces] = entry as unknown[];
    if (!isId(id) || !isCoordinate(x) || !isCoordinate(y) || !isCoordinate(rotation)) return null;
    if (!Array.isArray(pieces) || pieces.length === 0 || pieces.length > MAX_PIECES) return null;
    const ids: number[] = [];
    for (const piece of pieces as unknown[]) {
        if (!isId(piece)) return null;
        ids.push(piece);
    }

    return { id, x, y, rotation, pieces: ids.sort((a, b) => a - b) };
}

function isConnected(pieces: readonly number[], mates: MateIndex): boolean {
    const inGroup = new Set(pieces);
    const reached = new Set([pieces[0]]);
    const queue = [pieces[0]];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
        for (const mate of mates.get(next) ?? []) {
            if (inGroup.has(mate) && !reached.has(mate)) {
                reached.add(mate);
                queue.push(mate);
            }
        }
    }

    return reached.size === inGroup.size;
}

export function parseTable(groups: unknown, order: unknown, mates: MateIndex): RoomTable | null {
    if (!Array.isArray(groups) || groups.length < 1 || groups.length > MAX_PIECES) return null;
    const byId = new Map<number, RoomGroup>();
    const placed = new Set<number>();
    for (const entry of groups as unknown[]) {
        const group = parseGroup(entry);
        if (!group || byId.has(group.id)) return null;
        for (const piece of group.pieces) {
            if (!mates.has(piece) || placed.has(piece)) return null;
            placed.add(piece);
        }
        if (!isConnected(group.pieces, mates)) return null;
        byId.set(group.id, group);
    }
    if (placed.size !== mates.size) return null;

    if (!Array.isArray(order) || order.length !== byId.size) return null;
    const ordered = new Set<number>();
    for (const id of order as unknown[]) {
        if (typeof id !== 'number' || !byId.has(id) || ordered.has(id)) return null;
        ordered.add(id);
    }

    return { groups: byId, order: [...ordered] };
}

export function tableToWire(table: RoomTable): { groups: WireGroup[]; order: number[] } {
    return {
        groups: [...table.groups.values()]
            .sort((a, b) => a.id - b.id)
            .map((group): WireGroup => [group.id, group.x, group.y, group.rotation, [...group.pieces]]),
        order: [...table.order],
    };
}

export function transformOf(group: RoomGroup): WireTransform {
    return [group.id, group.x, group.y, group.rotation];
}

export function sharesMatePair(a: RoomGroup, b: RoomGroup, mates: MateIndex): boolean {
    const others = new Set(b.pieces);

    return a.pieces.some((piece) => [...(mates.get(piece) ?? [])].some((mate) => others.has(mate)));
}
