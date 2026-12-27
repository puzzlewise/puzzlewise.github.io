import type { GrabMessage, MoveMessage, WireHold, WireTransform } from './protocol.js';
import { transformOf, type RoomTable } from './room-table.js';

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
