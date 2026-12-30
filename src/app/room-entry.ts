import type { TableEdits } from '../interaction/table-edits.js';
import type { GameState } from '../model/types.js';
import type { Renderer } from '../renderer/index.js';
import type { RoomInvite } from '../rooms/protocol.js';
import { diagnostics } from '../diagnostics.js';
import { showToast } from '../ui/index.js';
import type { GameSession } from './game-session.js';
import { isInviteHash } from './invite-hash.js';

export interface OpenRoomDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install' | 'uninstall'>;
    tableEdits: TableEdits;
    renderer: Pick<Renderer, 'renderState' | 'setGroupOrder'>;
    flushSoloSave(): void;
    fitView(state: GameState): void;
    onRemoteChange(
        state: GameState,
        change: { merged: boolean; removedGroupIds: readonly number[] },
    ): void;
    onRoomClosed(): void;
}

export interface RoomHandle {
    heldByOthers(groupId: number): boolean;
    close(): void;
}

export type OpenRoom = (
    invite: RoomInvite,
    base: URL,
    deps: OpenRoomDeps,
    signal: AbortSignal,
) => Promise<RoomHandle | null>;

export interface RoomCode {
    openRoom: OpenRoom;
    parseInvite(hash: string): RoomInvite | null;
    roomsBaseUrl(): URL | null;
}

export interface RoomEntryDeps {
    loadRoomCode: () => Promise<RoomCode>;
    roomDeps: OpenRoomDeps;
}

export interface RoomEntry {
    tryOpen(): Promise<boolean>;
    inRoom(): boolean;
    leave(): boolean;
}

interface Visit {
    controller: AbortController;
    installed: boolean;
    replacedRoom: boolean;
}

export function createRoomEntry({ loadRoomCode, roomDeps }: RoomEntryDeps): RoomEntry {
    let visit: Visit | null = null;

    async function tryOpen(): Promise<boolean> {
        const { hash, pathname, search } = window.location;
        if (!isInviteHash(hash)) return false;
        history.replaceState(null, '', pathname + search);

        let code: RoomCode;
        try {
            code = await loadRoomCode();
        } catch (error) {
            diagnostics.warn('[rooms] could not load the room code', error);
            showToast("Couldn't join the room");
            return false;
        }
        const invite = code.parseInvite(hash);
        if (!invite) {
            showToast('Invalid invite link');
            return false;
        }
        const base = code.roomsBaseUrl();
        if (!base) {
            showToast('This version cannot open rooms');
            return false;
        }

        return enter(code.openRoom, invite, base);
    }

    async function enter(openRoom: OpenRoom, invite: RoomInvite, base: URL): Promise<boolean> {
        const replacedRoom = leave();
        const own: Visit = { controller: new AbortController(), installed: false, replacedRoom };
        visit = own;
        let closed = false;

        const handle = await openRoom(invite, base, {
            ...roomDeps,
            session: {
                install(state) {
                    own.installed = true;
                    roomDeps.session.install(state);
                },
                uninstall: () => roomDeps.session.uninstall(),
            },
            onRoomClosed() {
                closed = true;
                visit = null;
                roomDeps.onRoomClosed();
            },
        }, own.controller.signal);

        if (handle) return true;
        if (visit !== own) return closed;
        visit = null;
        if (replacedRoom) roomDeps.onRoomClosed();
        return replacedRoom;
    }

    function leave(): boolean {
        const left = visit;
        if (!left) return false;
        visit = null;
        left.controller.abort();
        if (left.installed) roomDeps.session.uninstall();
        return left.installed || left.replacedRoom;
    }

    return { tryOpen, inRoom: () => visit?.installed ?? false, leave };
}
