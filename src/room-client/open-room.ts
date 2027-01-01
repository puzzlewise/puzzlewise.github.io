import type { OpenRoomDeps, RoomHandle } from '../app/room-entry.js';
import { reportRoom, type RoomClosure } from '../app/room-report.js';
import { diagnostics } from '../diagnostics.js';
import { checkAndMarkWin } from '../game/index.js';
import type { GameState } from '../model/types.js';
import type { RoomInvite, ServerMessage } from '../rooms/protocol.js';
import { hideLoadingOverlay, showLoadingOverlay, showToast } from '../ui/index.js';
import { openRoomConnection, type ConnectionDeps, type RoomEnd } from './connection.js';
import type { GlideDeps } from './glide.js';
import { startGlidingSync } from './gliding-sync.js';
import { PLAYER_COLORS } from './player-colors.js';
import { applyRoomTable, buildRoomGame } from './room-game.js';
import { holdsOfOthers, type RoomSync } from './room-sync.js';

export { createRoom } from './create-room.js';
export { parseInvite } from './invite.js';

type Incoming<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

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
    transport: Pick<ConnectionDeps, 'createSocket' | 'timers'> & Pick<GlideDeps, 'now'> = {},
): Promise<RoomHandle | null> {
    const { container, session, tableEdits, renderer } = deps;
    const closing = new AbortController();
    const isClosed = (): boolean => closing.signal.aborted;
    let installed = false;
    let sync: RoomSync | null = null;
    let outlined: readonly number[] = [];
    let playerCount = 0;
    let arrive: (message: ServerMessage | null) => void = () => {};

    showLoadingOverlay(undefined, { onCancel: close });
    const connection = openRoomConnection({
        ...transport,
        base,
        invite,
        onMessage: receive,
        onEnd: (end, closeCode) => fail(installed ? CONNECTION_LOST : REFUSALS[end] ?? COULD_NOT_JOIN, end, closeCode),
    });
    signal.addEventListener('abort', close);

    try {
        const definition = await nextMessage('definition');
        if (!definition) return null;
        const state = await buildState(definition);
        if (!state || isClosed()) return null;
        const table = nextMessage('snapshot');
        connection.send({ t: 'ready' });
        const snapshot = await table;
        if (!snapshot || isClosed()) return null;
        if (!applyRoomTable(state, snapshot.groups)) {
            fail(COULD_NOT_JOIN, 'snapshot');
            return null;
        }
        checkAndMarkWin(state);
        const running = enter(state, snapshot);
        if (isClosed()) return null;

        return { heldByOthers: (groupId) => running.heldByOthers(groupId), close };
    } catch (error) {
        if (!isClosed()) diagnostics.warn('[rooms] could not open the room', error);
        fail(COULD_NOT_JOIN, 'error', error);
        return null;
    }

    function receive(message: ServerMessage): void {
        if (isClosed()) return;
        if (sync) sync.receive(message);
        else arrive(message);
    }

    function nextMessage<T extends ServerMessage['t']>(type: T): Promise<Incoming<T> | null> {
        return new Promise((resolve) => {
            arrive = (message) => {
                if (message === null || message.t === type) resolve(message as Incoming<T> | null);
            };
        });
    }

    async function buildState({ definition, digest }: Incoming<'definition'>): Promise<GameState | null> {
        const game = await buildRoomGame({
            definition,
            digest,
            viewport: {
                width: container.clientWidth || window.innerWidth,
                height: container.clientHeight || window.innerHeight,
            },
            signal: closing.signal,
        });
        if (game === 'cut-differs') {
            fail(CUT_DIFFERS, 'cut-differs');
            return null;
        }
        if (game === 'unreadable') {
            fail(COULD_NOT_JOIN, 'definition');
            return null;
        }

        return game;
    }

    function enter(state: GameState, { order, acked, holds, players, you }: Incoming<'snapshot'>): RoomSync {
        deps.parkOwnPuzzle();
        installed = true;
        session.install(state);
        renderer.setGroupOrder(order);
        deps.fitView(state);
        const started = startGlidingSync({
            state,
            tableEdits,
            connection,
            initial: { acked, holds, players, you },
            setOrder: (next) => renderer.setGroupOrder(next),
            onChanged: (change) => deps.onRemoteChange(state, change),
            onHolds: showHolds,
            onPlayers: ({ length }) => showPlayers(length),
            onRefused(groupIds) {
                deps.onRefused(groupIds);
                renderer.renderState(state);
            },
            onBroken: (cause, error) => fail(CONNECTION_LOST, `out-of-step ${cause}`, error),
            timers: transport.timers,
            now: transport.now,
            requestFrame: (callback) => { deps.requestFrame(callback); },
            render: () => renderer.renderState(state),
        });
        sync = started;
        const heldAtStart = holdsOfOthers(holds, you);
        if (heldAtStart.size > 0) showHolds(heldAtStart);
        hideLoadingOverlay();
        showPlayers(players.length);

        return started;
    }

    function showPlayers(count: number): void {
        if (count === playerCount) return;
        playerCount = count;
        deps.onPlayers(count);
    }

    function showHolds(holds: ReadonlyMap<number, number>): void {
        for (const id of outlined) {
            if (holds.has(id)) continue;
            renderer.setGroupHeld(id, null);
        }
        for (const [id, color] of holds) renderer.setGroupHeld(id, PLAYER_COLORS[color]);
        outlined = [...holds.keys()];
        deps.onHeldByOthers(outlined);
    }

    function fail(toast: string, reason: RoomClosure, detail?: unknown): void {
        if (isClosed()) return;
        reportRoom('closed', reason, detail);
        close();
        if (installed) session.uninstall();
        if (reason === 'gone') deps.onGone();
        showToast(toast);
        if (installed) deps.onRoomClosed();
    }

    function close(): void {
        if (isClosed()) return;
        const joining = !sync;
        closing.abort();
        signal.removeEventListener('abort', close);
        arrive(null);
        connection.close();
        sync?.stop();
        for (const id of outlined) renderer.setGroupHeld(id, null);
        if (joining) hideLoadingOverlay();
    }
}
