import type { RequestFrame } from '../interaction/frame-coalescer.js';
import type { TableEdits } from '../interaction/table-edits.js';
import type { GameState } from '../model/types.js';
import type { Renderer } from '../renderer/index.js';
import type { RoomInvite } from '../rooms/protocol.js';
import {
    hideLoadingOverlay, loadingOverlayCancelsWith, loadingOverlayInUse, showLoadingOverlay, showToast,
} from '../ui/index.js';
import type { GameSession } from './game-session.js';
import { forgetRoom, markShowing, readRoomRecord, rememberRoom, type RoomRecord } from './room-record.js';
import { reportRoom } from './room-report.js';

export interface OpenRoomDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install' | 'uninstall'>;
    tableEdits: TableEdits;
    renderer: Pick<Renderer, 'renderState' | 'setGroupOrder' | 'setGroupHeld'>;
    parkOwnPuzzle(): void;
    requestFrame: RequestFrame;
    fitView(state: GameState): void;
    onRemoteChange(
        state: GameState,
        change: { merged: boolean },
    ): void;
    onHeldByOthers(groupIds: readonly number[]): void;
    onRefused(groupIds: readonly number[]): void;
    onRoomClosed(): void;
    onPlayers(count: number): void;
    onGone(): void;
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

export type CreateFailure = 'unreachable' | 'closed-today' | 'too-many' | 'update' | 'refused' | 'unknown';
export type CreateResult = { invite: RoomInvite } | { failed: CreateFailure };

export interface RoomCode {
    openRoom: OpenRoom;
    parseInvite(hash: string): RoomInvite | null;
    createRoom(state: GameState, order: readonly number[], base: URL, signal: AbortSignal): Promise<CreateResult | null>;
}

export type RoomStatus =
    | { kind: 'none' }
    | { kind: 'remembered' }
    | { kind: 'in-room'; players: number };

export interface RoomEntryDeps {
    base: URL | null;
    loadRoomCode: () => Promise<RoomCode>;
    roomDeps: Omit<OpenRoomDeps, 'onRoomClosed' | 'onPlayers' | 'onGone'>;
    cancelSoloStarts(): void;
    ensureOwnPuzzle(): void;
    ownTable(): { state: GameState; order: readonly number[] } | null;
    ownPuzzleMoved(moved: GameState): void;
    keepRoomPuzzle(): boolean;
}

export interface RoomEntry {
    tryOpen(inviteHash: string): Promise<boolean>;
    resume(): Promise<boolean>;
    resumeAtBoot(): Promise<boolean>;
    create(): Promise<RoomInvite | null>;
    showOwn(): boolean;
    leaveRoom(options: { keepCopy: boolean }): void;
    invite(): RoomInvite | null;
    status(): RoomStatus;
    onChange(listener: () => void): void;
    inRoom(): boolean;
    heldByOthers(groupId: number): boolean;
}

interface Visit {
    invite: RoomInvite;
    controller: AbortController;
    installed: boolean;
    players: number;
    handle: RoomHandle | null;
}

const COULD_NOT_JOIN = "Couldn't join the room";
const COULD_NOT_CREATE = "Couldn't create the room";
const NOT_REMEMBERED = "The room can't be remembered on this device";

const CREATE_FAILURES: Record<CreateFailure, string> = {
    unreachable: "Couldn't reach the room server",
    'closed-today': 'No more rooms can be created today',
    'too-many': 'Too many rooms were created from here. Try again in a few minutes.',
    update: 'Update the app to create a room',
    refused: "This puzzle can't be shared",
    unknown: COULD_NOT_CREATE,
};

export function createRoomEntry({
    base,
    loadRoomCode,
    roomDeps,
    cancelSoloStarts,
    ensureOwnPuzzle,
    ownTable,
    ownPuzzleMoved,
    keepRoomPuzzle,
}: RoomEntryDeps): RoomEntry {
    const listeners: (() => void)[] = [];
    let visit: Visit | null = null;
    let creating: AbortController | null = null;
    const opening = new Set<AbortController>();
    let departures = 0;

    async function tryOpen(inviteHash: string): Promise<boolean> {
        if (!base) {
            showToast('This version cannot open rooms');
            return false;
        }

        return open(({ parseInvite }) => {
            const invite = parseInvite(inviteHash);
            if (!invite) showToast('Invalid invite link');
            return invite;
        }, base);
    }

    async function resume(): Promise<boolean> {
        if (!base || !currentRecord()) return false;

        return open(() => currentRecord()?.invite ?? null, base);
    }

    async function resumeAtBoot(): Promise<boolean> {
        return currentRecord()?.showing === 'room' ? resume() : false;
    }

    async function open(inviteFrom: (code: RoomCode) => RoomInvite | null, server: URL): Promise<boolean> {
        const departuresBefore = departures;
        const own = new AbortController();
        opening.add(own);
        if (!loadingOverlayInUse()) showLoadingOverlay(undefined, { onCancel: giveUpOpening });
        const code = await Promise.race([roomCodeOrNull(), aborted(own.signal)]);
        opening.delete(own);
        if (own.signal.aborted) return false;
        if (departures !== departuresBefore) return true;
        const invite = code ? inviteFrom(code) : null;
        if (!code || !invite) {
            if (opening.size === 0 && loadingOverlayCancelsWith(giveUpOpening)) hideLoadingOverlay();
            if (!code) showToast(COULD_NOT_JOIN);
            return false;
        }
        await join(code.openRoom, invite, server, roomDeps);

        return true;
    }

    async function roomCodeOrNull(): Promise<RoomCode | null> {
        try {
            return await loadRoomCode();
        } catch (error) {
            reportRoom('closed', 'code', error);
            return null;
        }
    }

    function giveUpOpening(): void {
        if (opening.size === 0) return;
        for (const waiting of opening) waiting.abort();
        opening.clear();
        hideLoadingOverlay();
    }

    async function create(): Promise<RoomInvite | null> {
        if (!base) return null;
        const table = ownTable();
        if (!table) return null;
        giveUpCreating();
        const own = new AbortController();
        creating = own;
        showLoadingOverlay('Creating room…', { onCancel: giveUpCreating });

        const created = await requestRoom(table, base, own.signal);
        if (!created || own.signal.aborted) return null;
        creating = null;
        if (!('invite' in created)) {
            hideLoadingOverlay();
            showToast(created.toast);
            return null;
        }
        const { openRoom, invite } = created;
        const remembered = await join(openRoom, invite, base, { ...roomDeps, fitView: () => {} });
        if (!remembered) return null;
        ownPuzzleMoved(table.state);

        return invite;
    }

    async function requestRoom(
        { state, order }: NonNullable<ReturnType<RoomEntryDeps['ownTable']>>,
        server: URL,
        signal: AbortSignal,
    ): Promise<{ openRoom: OpenRoom; invite: RoomInvite } | { toast: string } | null> {
        let code: RoomCode;
        try {
            code = await loadRoomCode();
        } catch (error) {
            reportRoom('failed', 'create', error);
            return { toast: COULD_NOT_CREATE };
        }
        if (signal.aborted) return null;
        const created = await code.createRoom(state, order, server, signal);
        if (!created) return null;

        return 'invite' in created
            ? { openRoom: code.openRoom, invite: created.invite }
            : { toast: CREATE_FAILURES[created.failed] };
    }

    function giveUpCreating(): void {
        if (!creating) return;
        creating.abort();
        creating = null;
        hideLoadingOverlay();
    }

    async function join(
        openRoom: OpenRoom,
        invite: RoomInvite,
        server: URL,
        deps: RoomEntryDeps['roomDeps'],
    ): Promise<boolean> {
        giveUpCreating();
        endVisit();
        cancelSoloStarts();
        const own: Visit = {
            invite, controller: new AbortController(), installed: false, players: 0, handle: null,
        };
        visit = own;

        const handle = await openRoom(invite, server, {
            ...deps,
            session: {
                install(state) {
                    own.installed = true;
                    deps.session.install(state);
                },
                uninstall: () => deps.session.uninstall(),
            },
            onPlayers(count) {
                own.players = count;
                changed();
            },
            onGone: () => forget(invite.room),
            onRoomClosed() {
                visit = null;
                changed();
                ensureOwnPuzzle();
            },
        }, own.controller.signal);

        own.handle = handle;
        if (visit !== own) return false;
        if (!handle) {
            visit = null;
            changed();
            ensureOwnPuzzle();
            return false;
        }
        const remembered = rememberRoom(invite);
        if (!remembered) showToast(NOT_REMEMBERED);
        changed();

        return remembered;
    }

    function showOwn(): boolean {
        departures += 1;
        giveUpCreating();
        const room = visit?.invite.room ?? null;
        const left = endVisit();
        if (currentRecord()) markShowing('own', room);
        changed();

        return left || opening.size > 0;
    }

    function leaveRoom({ keepCopy }: { keepCopy: boolean }): void {
        const left = visit;
        if (keepCopy && left?.installed) {
            endVisit({ uninstall: false });
            if (keepRoomPuzzle()) forget(left.invite.room);
            return;
        }
        const room = currentInvite()?.room;
        if (room !== undefined) forget(room);
        if (!left) return;
        endVisit();
        ensureOwnPuzzle();
    }

    function endVisit({ uninstall } = { uninstall: true }): boolean {
        const left = visit;
        if (!left) return false;
        visit = null;
        left.controller.abort();
        if (left.installed && uninstall) roomDeps.session.uninstall();
        changed();

        return true;
    }

    function forget(room: string): void {
        forgetRoom(room);
        changed();
    }

    function currentRecord(): RoomRecord | null {
        return base && readRoomRecord();
    }

    function currentInvite(): RoomInvite | null {
        return visit?.invite ?? currentRecord()?.invite ?? null;
    }

    function status(): RoomStatus {
        if (visit?.installed) return { kind: 'in-room', players: visit.players };
        return { kind: currentRecord() ? 'remembered' : 'none' };
    }

    function changed(): void {
        for (const listener of listeners) listener();
    }

    return {
        tryOpen,
        resume,
        resumeAtBoot,
        create,
        showOwn,
        leaveRoom,
        invite: currentInvite,
        status,
        onChange: (listener) => { listeners.push(listener); },
        inRoom: () => visit?.installed ?? false,
        heldByOthers: (groupId) => visit?.handle?.heldByOthers(groupId) ?? false,
    };
}

function aborted(signal: AbortSignal): Promise<null> {
    return new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve(null), { once: true });
    });
}
