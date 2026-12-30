import { tryGetGroup } from '../model/helpers.js';
import type { GameState } from '../model/types.js';
import type { Renderer } from '../renderer/types.js';
import { applyTableEdit, readGroupTransforms, type GroupMerge, type TableEdit } from '../game/table-edit.js';

export interface TableEdits {
    hold(groupIds: readonly number[], options: { raise: boolean }): void;
    move(groupIds: readonly number[], change: () => void): void;
    commit(groupIds: readonly number[], change?: () => readonly GroupMerge[]): void;
    raise(groupId: number): void;
    applyRemote(edit: TableEdit): boolean;
    setListener(listener: ((edit: TableEdit) => void) | null): void;
}

export function createTableEdits(deps: {
    getState: () => GameState | undefined;
    renderer: Pick<Renderer, 'bringGroupToFront'>;
}): TableEdits {
    const { getState, renderer } = deps;
    let listener: ((edit: TableEdit) => void) | null = null;
    let commitRaises: number[] | null = null;

    return {
        hold(groupIds, options) {
            if (!getState()) return;
            const raised = options.raise ? [...groupIds].reverse() : [];
            for (const id of raised) renderer.bringGroupToFront(id);
            listener?.({ kind: 'hold', groupIds, raised });
        },

        move(groupIds, change) {
            const state = getState();
            if (!state) return;
            change();
            listener?.({ kind: 'move', groups: readGroupTransforms(state, groupIds) });
        },

        commit(groupIds, change) {
            const state = getState();
            if (!state) return;
            const released = groupIds.filter((id) => tryGetGroup(state, id));
            const raised: number[] = [];
            let merges: readonly GroupMerge[];
            commitRaises = raised;
            try {
                merges = change?.() ?? [];
            } finally {
                commitRaises = null;
            }
            listener?.({
                kind: 'commit',
                groups: readGroupTransforms(state, groupIds),
                merges,
                raised,
                released,
            });
        },

        raise(groupId) {
            renderer.bringGroupToFront(groupId);
            if (commitRaises) {
                commitRaises.push(groupId);
                return;
            }
            listener?.({ kind: 'commit', groups: [], merges: [], raised: [groupId], released: [] });
        },

        applyRemote(edit) {
            const state = getState();
            if (!state) return false;
            const applied = applyTableEdit(state, edit);
            if (edit.kind !== 'move') {
                for (const id of edit.raised) renderer.bringGroupToFront(id);
            }
            return applied;
        },

        setListener(next) {
            listener = next;
        },
    };
}
