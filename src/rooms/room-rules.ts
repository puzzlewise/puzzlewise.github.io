import type { MateIndex } from './mate-graph.js';
import type { CommitMessage, GrabMessage, MoveMessage, WireHold, WireMerge, WireTransform } from './protocol.js';
import { sharesMatePair, transformOf, type RoomTable } from './room-table.js';

export type Holds = ReadonlyMap<number, number>;

export interface GrabResult {
    granted: number[];
    taken: WireHold[];
    skipped: WireTransform[];
    raised: number[];
}

function raise(table: RoomTable, ids: readonly number[]): void {
    for (const id of ids) {
        const at = table.order.indexOf(id);
        if (at !== -1) table.order.splice(at, 1);
        table.order.push(id);
    }
}

export function applyGrab(
    table: RoomTable,
    holds: Holds,
    stale: ReadonlySet<number>,
    color: number,
    grab: GrabMessage,
): GrabResult | null {
    if (grab.groups.some((id) => !table.groups.has(id))) return null;

    const granted: number[] = [];
    const taken: WireHold[] = [];
    const skipped: WireTransform[] = [];
    for (const id of grab.groups) {
        const group = table.groups.get(id);
        const holder = holds.get(id);
        if (!group) continue;
        if (holder === undefined || holder === color) {
            granted.push(id);
        } else if (stale.has(holder)) {
            granted.push(id);
            taken.push([id, holder]);
        } else {
            skipped.push(transformOf(group));
        }
    }

    const raised = grab.raised.filter((id) => granted.includes(id));
    raise(table, raised);

    return { granted, taken, skipped, raised };
}

export function applyMove(table: RoomTable, holds: Holds, color: number, move: MoveMessage): WireTransform[] {
    const accepted: WireTransform[] = [];
    for (const transform of move.groups) {
        const [id, x, y, rotation] = transform;
        const group = table.groups.get(id);
        if (!group || holds.get(id) !== color) continue;
        group.x = x;
        group.y = y;
        group.rotation = rotation;
        accepted.push([id, x, y, rotation]);
    }

    return accepted;
}

export interface CommitResult {
    groups: WireTransform[];
    merges: WireMerge[];
    raised: number[];
    skipped: WireTransform[];
}

function mergesAreValid(
    table: RoomTable,
    mates: MateIndex,
    heldByOther: (id: number) => boolean,
    merges: readonly WireMerge[],
): boolean {
    const members = new Map<number, number[]>();
    const absorbed = new Set<number>();
    for (const [from, into] of merges) {
        const a = table.groups.get(from);
        const b = table.groups.get(into);
        if (!a || !b || from === into || absorbed.has(from) || absorbed.has(into)) return false;
        if (heldByOther(from) || heldByOther(into)) return false;
        const fromPieces = members.get(from) ?? a.pieces;
        const intoPieces = members.get(into) ?? b.pieces;
        if (!sharesMatePair({ ...a, pieces: fromPieces }, { ...b, pieces: intoPieces }, mates)) return false;
        members.set(into, [...intoPieces, ...fromPieces]);
        absorbed.add(from);
    }

    return true;
}

export function applyCommit(
    table: RoomTable,
    mates: MateIndex,
    holds: Holds,
    color: number,
    commit: CommitMessage,
): CommitResult | null {
    const heldByOther = (id: number): boolean => {
        const holder = holds.get(id);

        return holder !== undefined && holder !== color;
    };
    if (commit.groups.some(([id]) => !table.groups.has(id))) return null;
    if (!mergesAreValid(table, mates, heldByOther, commit.merges)) return null;

    const groups: WireTransform[] = [];
    const skipped: WireTransform[] = [];
    for (const [id, x, y, rotation] of commit.groups) {
        const group = table.groups.get(id);
        if (!group) continue;
        if (heldByOther(id)) {
            skipped.push(transformOf(group));
            continue;
        }
        group.x = x;
        group.y = y;
        group.rotation = rotation;
        groups.push([id, x, y, rotation]);
    }

    for (const [from, into] of commit.merges) {
        const absorbed = table.groups.get(from);
        const survivor = table.groups.get(into);
        if (!absorbed || !survivor) continue;
        survivor.pieces = [...survivor.pieces, ...absorbed.pieces].sort((a, b) => a - b);
        table.groups.delete(from);
        table.order = table.order.filter((id) => id !== from);
    }

    const raised = commit.raised.filter((id) => table.groups.has(id) && !heldByOther(id));
    raise(table, raised);

    return { groups, merges: commit.merges.map(([from, into]): WireMerge => [from, into]), raised, skipped };
}
