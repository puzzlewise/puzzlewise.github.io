import type { GameState } from '../model/types.js';
import { tryGetGroup } from '../model/helpers.js';
import { absorbGroup } from './absorb-group.js';

export interface GroupMerge {
    from: number;
    into: number;
}

export interface GroupTransform {
    id: number;
    x: number;
    y: number;
    rotation: number;
}

export type TableEdit =
    | { kind: 'hold'; groupIds: readonly number[]; raised: readonly number[] }
    | { kind: 'move'; groups: readonly GroupTransform[] }
    | {
        kind: 'commit';
        groups: readonly GroupTransform[];
        merges: readonly GroupMerge[];
        raised: readonly number[];
        released: readonly number[];
    };

export function readGroupTransforms(state: GameState, groupIds: readonly number[]): GroupTransform[] {
    return groupIds.flatMap((id) => {
        const group = tryGetGroup(state, id);
        return group ? [{ id, x: group.position.x, y: group.position.y, rotation: group.rotation }] : [];
    });
}

export function applyTableEdit(state: GameState, edit: TableEdit): boolean {
    if (edit.kind === 'hold') return true;

    for (const { id, x, y, rotation } of edit.groups) {
        const group = tryGetGroup(state, id);
        if (!group) return false;
        group.position = { x, y };
        group.rotation = rotation;
    }
    if (edit.kind === 'move') return true;

    return edit.merges.every(({ from, into }) => absorbGroup(state, from, into));
}
