import type { OpenRoomDeps, RoomHandle } from '../app/room-entry.js';
import { diagnostics } from '../diagnostics.js';
import { checkAndMarkWin } from '../game/index.js';
import type { GameState } from '../model/types.js';
import type { RoomInvite, ServerMessage } from '../rooms/protocol.js';
import { hideLoadingOverlay, showLoadingOverlay, showToast } from '../ui/index.js';
import { openRoomConnection, type ConnectionDeps, type RoomEnd } from './connection.js';
import { PLAYER_COLORS } from './player-colors.js';
import { applyRoomTable, buildRoomGame } from './room-game.js';
import { holdsOfOthers, startRoomSync, type RoomSync } from './room-sync.js';

export { createRoom } from './create-room.js';
export { parseInvite } from './invite.js';
export { roomsBaseUrl } from './rooms-config.js';

type Definition = Extract<ServerMessage, { t: 'definition' }>;
type Snapshot = Extract<ServerMessage, { t: 'snapshot' }>;

const COULD_NOT_JOIN = "Couldn't join the room";
const CUT_DIFFERS = "This room's puzzle cannot be opened on this device";
const CONNECTION_LOST = 'Lost the connection to the room';

const REFUSALS: Partial<Record<RoomEnd, string>> = {
    gone: 'This room no longer exists',
    full: 'The room is full',
    update: 'Update the app to join this room',
    'closed-today': 'Rooms are closed for today',
};

export async function openRoom(
    invite: RoomInvite,
    base: URL,
    deps: OpenRoomDeps,
    signal: AbortSignal,
    transport: Pick<ConnectionDeps, 'createSocket' | 'timers'> = {},
): Promise<RoomHandle | null> {
    const { container, session, tableEdits, renderer } = deps;
    const closing = new AbortController();
    const isClosed = (): boolean => closing.signal.aborted;
    const waiting: ServerMessage[] = [];
    let definition: Definition | null = null;
    let snapshot: Snapshot | null = null;
    let installed = false;
    let sync: RoomSync | null = null;
    let outlined: readonly number[] = [];
    let settleArrival = (): void => {};
    const arrival = new Promise<void>((resolve) => { settleArrival = resolve; });

    showLoadingOverlay(undefined, { onCancel: () => fail(COULD_NOT_JOIN) });
    const connection = openRoomConnection({
        ...transport,
        base,
        invite,
        onMessage: receive,
        onEnd: (end) => fail(installed ? CONNECTION_LOST : REFUSALS[end] ?? COULD_NOT_JOIN),
    });
    signal.addEventListener('abort', close);

    try {
        await arrival;
        if (isClosed()) return null;
        const state = await buildState(definition!, snapshot!);
        if (!state || isClosed()) return null;
        const running = enter(state, snapshot!);
        if (isClosed()) return null;

        return { heldByOthers: (groupId) => running.heldByOthers(groupId), close };
    } catch (error) {
        if (!isClosed()) diagnostics.warn('[rooms] could not open the room', error);
        fail(COULD_NOT_JOIN);
        return null;
    }

    function receive(message: ServerMessage): void {
        if (isClosed()) return;
        if (sync) sync.receive(message);
        else if (message.t === 'definition') definition ??= message;
        else if (snapshot) waiting.push(message);
        else if (message.t === 'snapshot') snapshot = message;
        if (definition && snapshot) settleArrival();
    }

    async function buildState(
        { definition: encoded, digest }: Definition,
        { groups }: Snapshot,
    ): Promise<GameState | null> {
        const game = await buildRoomGame({
            definition: encoded,
            digest,
            viewport: {
                width: container.clientWidth || window.innerWidth,
                height: container.clientHeight || window.innerHeight,
            },
            signal: closing.signal,
        });
        if (game === 'cut-differs') {
            fail(CUT_DIFFERS);
            return null;
        }
        if (game === 'unreadable' || !applyRoomTable(game.state, groups)) {
            fail(COULD_NOT_JOIN);
            return null;
        }
        checkAndMarkWin(game.state);

        return game.state;
    }

    function enter(state: GameState, { order, acked, holds, players, you }: Snapshot): RoomSync {
        deps.flushSoloSave();
        installed = true;
        session.install(state);
        renderer.setGroupOrder(order);
        deps.fitView(state);
        const started = startRoomSync({
            state,
            tableEdits,
            connection,
            initial: { acked, holds, players, you },
            setOrder(next) {
                renderer.renderState(state);
                renderer.setGroupOrder(next);
            },
            onChanged: (change) => deps.onRemoteChange(state, change),
            onHolds: showHolds,
            onPlayers: () => {},
            onRefused(groupIds) {
                deps.onRefused(groupIds);
                renderer.renderState(state);
            },
            onBroken: () => fail(CONNECTION_LOST),
            timers: transport.timers,
        });
        sync = started;
        const heldAtStart = holdsOfOthers(holds, you);
        if (heldAtStart.size > 0) showHolds(heldAtStart);
        hideLoadingOverlay();
        for (const message of waiting.splice(0)) started.receive(message);

        return started;
    }

    function showHolds(holds: ReadonlyMap<number, number>): void {
        for (const id of outlined) if (!holds.has(id)) renderer.setGroupHeld(id, null);
        for (const [id, color] of holds) renderer.setGroupHeld(id, PLAYER_COLORS[color]);
        outlined = [...holds.keys()];
        deps.onHeldByOthers(outlined);
    }

    function fail(toast: string): void {
        if (isClosed()) return;
        close();
        if (installed) session.uninstall();
        showToast(toast);
        if (installed) deps.onRoomClosed();
    }

    function close(): void {
        if (isClosed()) return;
        const joining = !sync;
        closing.abort();
        signal.removeEventListener('abort', close);
        settleArrival();
        connection.close();
        sync?.stop();
        if (joining) hideLoadingOverlay();
    }
}
