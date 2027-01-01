import type { RequestFrame } from '../interaction/frame-coalescer.js';
import type { TableEdits } from '../interaction/table-edits.js';
import type { GameState } from '../model/types.js';
import type { Renderer } from '../renderer/index.js';
import type { RoomInvite } from '../rooms/protocol.js';
import { showToast } from '../ui/index.js';
import type { GameSession } from './game-session.js';
import { reportRoom } from './room-report.js';

export interface OpenRoomDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install' | 'uninstall'>;
    tableEdits: TableEdits;
    renderer: Pick<Renderer, 'renderState' | 'setGroupOrder' | 'setGroupHeld'>;
    flushSoloSave(): void;
    requestFrame: RequestFrame;
    fitView(state: GameState): void;
    onRemoteChange(
        state: GameState,
        change: { merged: boolean },
    ): void;
    onHeldByOthers(groupIds: readonly number[]): void;
    onRefused(groupIds: readonly number[]): void;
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

export type CreateFailure = 'unreachable' | 'closed-today' | 'too-many' | 'update' | 'refused';
export type CreateResult = { invite: RoomInvite } | { failed: CreateFailure };

export interface RoomCode {
    openRoom: OpenRoom;
    parseInvite(hash: string): RoomInvite | null;
    createRoom(state: GameState, order: readonly number[], base: URL): Promise<CreateResult>;
}

export interface RoomEntryDeps {
    loadRoomCode: () => Promise<RoomCode>;
    base: URL | null;
    roomDeps: Omit<OpenRoomDeps, 'onRoomClosed'>;
    cancelSoloStarts(): void;
    ensureOwnPuzzle(): void;
}

export interface RoomEntry {
    tryOpen(inviteHash: string): Promise<boolean>;
    inRoom(): boolean;
    heldByOthers(groupId: number): boolean;
    leave(): boolean;
}

interface Visit {
    controller: AbortController;
    installed: boolean;
    handle: RoomHandle | null;
}

export function createRoomEntry(
    { loadRoomCode, base, roomDeps, cancelSoloStarts, ensureOwnPuzzle }: RoomEntryDeps,
): RoomEntry {
    let visit: Visit | null = null;
    let loading = 0;
    let departures = 0;

    async function tryOpen(inviteHash: string): Promise<boolean> {
        if (!base) {
            showToast('This version cannot open rooms');
            return false;
        }
        const departuresBefore = departures;
        let code: RoomCode | null = null;
        loading += 1;
        try {
            code = await loadRoomCode();
        } catch (error) {
            reportRoom('closed', 'code', error);
        }
        loading -= 1;
        if (departures !== departuresBefore) return true;
        if (!code) {
            showToast("Couldn't join the room");
            return false;
        }
        const invite = code.parseInvite(inviteHash);
        if (!invite) {
            showToast('Invalid invite link');
            return false;
        }

        return enter(code.openRoom, invite, base);
    }

    async function enter(openRoom: OpenRoom, invite: RoomInvite, server: URL): Promise<boolean> {
        endVisit();
        cancelSoloStarts();
        const own: Visit = { controller: new AbortController(), installed: false, handle: null };
        visit = own;

        const handle = await openRoom(invite, server, {
            ...roomDeps,
            session: {
                install(state) {
                    own.installed = true;
                    roomDeps.session.install(state);
                },
                uninstall: () => roomDeps.session.uninstall(),
            },
            onRoomClosed() {
                visit = null;
                ensureOwnPuzzle();
            },
        }, own.controller.signal);

        own.handle = handle;
        if (handle || visit !== own) return true;
        visit = null;
        ensureOwnPuzzle();
        return true;
    }

    function leave(): boolean {
        departures += 1;
        const left = endVisit();
        return left || loading > 0;
    }

    function endVisit(): boolean {
        const left = visit;
        if (!left) return false;
        visit = null;
        left.controller.abort();
        if (left.installed) roomDeps.session.uninstall();
        return true;
    }

    return {
        tryOpen,
        inRoom: () => visit?.installed ?? false,
        heldByOthers: (groupId) => visit?.handle?.heldByOthers(groupId) ?? false,
        leave,
    };
}
