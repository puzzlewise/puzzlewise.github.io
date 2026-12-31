import { readGroupTransforms, type TableEdit } from '../game/table-edit.js';
import type { TableEdits } from '../interaction/table-edits.js';
import { createGlide, type Glide, type GlideDeps } from './glide.js';
import { holdsOfOthers, startRoomSync, toWire, type RoomSync, type RoomSyncDeps } from './room-sync.js';

export type GlidingSyncDeps = Omit<RoomSyncDeps, 'moveRemote'> & Pick<GlideDeps, 'now' | 'requestFrame' | 'render'>;

export function startGlidingSync(deps: GlidingSyncDeps): RoomSync {
    const { state, tableEdits, now, requestFrame, render } = deps;
    let held: readonly number[] = [...holdsOfOthers(deps.initial.holds, deps.initial.you).keys()];
    const glide = createGlide({
        now,
        requestFrame,
        read: (id) => readGroupTransforms(state, [id]).map(toWire)[0],
        apply: (id, x, y, rotation) => tableEdits.applyRemote({ kind: 'move', groups: [{ id, x, y, rotation }] }),
        render,
    });
    const sync = startRoomSync({
        ...deps,
        tableEdits: endingGlides(tableEdits, glide),
        setOrder(order) {
            glide.stop();
            render();
            deps.setOrder(order);
        },
        onHolds(holds) {
            for (const id of held) {
                if (!holds.has(id)) glide.snap(id);
            }
            held = [...holds.keys()];
            deps.onHolds(holds);
        },
        moveRemote: (transform) => glide.to(transform),
    });

    return {
        receive: (message) => sync.receive(message),
        heldByOthers: (groupId) => sync.heldByOthers(groupId),
        stop() {
            sync.stop();
            glide.stop();
        },
    };
}

function endingGlides(
    tableEdits: Pick<TableEdits, 'applyRemote' | 'setListener'>,
    glide: Glide,
): Pick<TableEdits, 'applyRemote' | 'setListener'> {
    return {
        applyRemote(edit) {
            if (edit.kind !== 'hold') dropAll(edit);
            return tableEdits.applyRemote(edit);
        },
        setListener(listener) {
            tableEdits.setListener(listener && ((edit) => {
                dropAll(edit);
                listener(edit);
            }));
        },
    };

    function dropAll(edit: TableEdit): void {
        const ids = edit.kind === 'hold' ? edit.groupIds : edit.groups.map(({ id }) => id);
        for (const id of ids) glide.drop(id);
    }
}
