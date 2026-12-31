import { reportRoom, type SyncFailure } from '../app/room-report.js';
import { diagnostics } from '../diagnostics.js';
import { readGroupTransforms, type GroupTransform, type TableEdit } from '../game/table-edit.js';
import type { TableEdits } from '../interaction/table-edits.js';
import { tryGetGroup } from '../model/helpers.js';
import type { GameState } from '../model/types.js';
import type {
    CommitMessage,
    GrabMessage,
    ServerMessage,
    WireHold,
    WireTransform,
} from '../rooms/protocol.js';
import { DEFAULT_TIMERS, type RoomConnection, type Timers } from './connection.js';
import { createMoveThrottle } from './move-throttle.js';
import { applyRoomTable } from './room-game.js';

export interface RoomSyncDeps {
    state: GameState;
    tableEdits: Pick<TableEdits, 'applyRemote' | 'setListener'>;
    connection: Pick<RoomConnection, 'send' | 'setHolding'>;
    initial: { acked: number; holds: readonly WireHold[]; players: readonly number[]; you: number };
    setOrder(order: readonly number[]): void;
    onChanged(change: { merged: boolean; removedGroupIds: readonly number[] }): void;
    onHolds(holds: ReadonlyMap<number, number>): void;
    onPlayers(players: readonly number[], you: number): void;
    onRefused(groups: readonly number[]): void;
    onBroken(cause: SyncFailure, error?: unknown): void;
    moveRemote(transform: WireTransform): void;
    timers?: Timers;
}

export interface RoomSync {
    receive(message: ServerMessage): void;
    heldByOthers(groupId: number): boolean;
    stop(): void;
}

type Incoming<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;
type NumberedMessage = GrabMessage | CommitMessage;

export function startRoomSync({
    state,
    tableEdits,
    connection,
    initial,
    setOrder,
    onChanged,
    onHolds,
    onPlayers,
    onRefused,
    onBroken,
    moveRemote,
    timers = DEFAULT_TIMERS,
}: RoomSyncDeps): RoomSync {
    let { you } = initial;
    let players = [...initial.players];
    let holds = holdsOfOthers(initial.holds, you);
    const held = new Set<number>();
    let lastNumber = initial.acked;
    let unanswered: NumberedMessage[] = [];
    let missing = new Set<number>();
    let awaitingSnapshot = false;
    let failedBefore = false;
    let stopped = false;

    const moves = createMoveThrottle((groupIds) => guarded(() => sendMove(groupIds)), timers);
    tableEdits.setListener((edit) => guarded(() => sendEdit(edit)));

    function guarded(action: () => void): void {
        if (stopped) return;
        try {
            action();
        } catch (error) {
            diagnostics.warn('[rooms] could not keep the table in step', error);
            giveUp('error', error);
        }
    }

    function giveUp(cause: SyncFailure, error?: unknown): void {
        if (stopped) return;
        stop();
        onBroken(cause, error);
    }

    function stop(): void {
        if (stopped) return;
        stopped = true;
        moves.stop();
        tableEdits.setListener(null);
    }

    function sendEdit(edit: TableEdit): void {
        switch (edit.kind) {
            case 'hold':
                if (edit.groupIds.length === 0) return;
                for (const id of edit.groupIds) held.add(id);
                connection.setHolding(true);
                sendNumbered({ t: 'grab', n: ++lastNumber, groups: [...edit.groupIds], raised: [...edit.raised] });
                break;
            case 'move':
                moves.add(edit.groups.map(({ id }) => id));
                break;
            case 'commit': {
                const listed = edit.groups.map(({ id }) => id);
                const alsoReleased = readGroupTransforms(state, [...held].filter((id) => !listed.includes(id)));
                const placed = [...edit.groups, ...alsoReleased];
                moves.flushExcept(placed.map(({ id }) => id));
                held.clear();
                connection.setHolding(false);
                sendNumbered({
                    t: 'commit',
                    n: ++lastNumber,
                    groups: placed.map(toWire),
                    merges: edit.merges.map(({ from, into }) => [from, into]),
                    raised: [...edit.raised],
                });
                break;
            }
        }
    }

    function sendMove(groupIds: readonly number[]): void {
        const groups = readGroupTransforms(state, groupIds).map(toWire);
        if (groups.length > 0) connection.send({ t: 'move', groups });
    }

    function sendNumbered(message: NumberedMessage): void {
        unanswered.push(message);
        connection.send(message);
    }

    function handle(message: ServerMessage): void {
        switch (message.t) {
            case 'grab':
                if (!awaitingSnapshot) receiveGrab(message);
                break;
            case 'move':
                if (!awaitingSnapshot) receiveMove(message);
                break;
            case 'commit':
                if (!awaitingSnapshot) receiveCommit(message);
                break;
            case 'ack':
                receiveAck(message);
                break;
            case 'snapshot':
                receiveSnapshot(message);
                break;
            case 'joined':
                players = [...players.filter((color) => color !== message.color), message.color];
                onPlayers(players, you);
                break;
            case 'left':
                changeHolds((next) => {
                    for (const [id, color] of holds) if (color === message.color) next.delete(id);
                });
                players = players.filter((color) => color !== message.color);
                onPlayers(players, you);
                break;
        }
    }

    function receiveGrab({ by, groups, raised }: Incoming<'grab'>): void {
        if (!apply({ kind: 'hold', groupIds: groups, raised })) return;
        changeHolds((next) => {
            for (const id of groups) next.set(id, by);
        });
        onChanged({ merged: false, removedGroupIds: [] });
    }

    function receiveMove({ groups }: Incoming<'move'>): void {
        if (!groups.every(([id]) => tryGetGroup(state, id))) {
            resyncAfterFailure('move');
            return;
        }
        for (const transform of groups) moveRemote(transform);
        if (groups.length > 0) failedBefore = false;
    }

    function receiveCommit({ groups, merges, raised, released }: Incoming<'commit'>): void {
        const applied = apply({
            kind: 'commit',
            groups: groups.map(fromWire),
            merges: merges.map(([from, into]) => ({ from, into })),
            raised,
            released: [],
        });
        if (!applied) return;
        const removedGroupIds = merges.map(([from]) => from);
        changeHolds((next) => {
            for (const id of [...released, ...removedGroupIds]) next.delete(id);
        });
        onChanged({ merged: merges.length > 0, removedGroupIds });
    }

    function receiveAck({ n, skipped }: Incoming<'ack'>): void {
        const answered = unanswered.find((message) => message.n === n);
        unanswered = unanswered.filter((message) => message.n > n);
        if (!answered || awaitingSnapshot) return;
        if (missing.has(n)) {
            requestSnapshot();
            return;
        }

        if (answered.t === 'grab') {
            forgetPreviousHolders(answered, skipped);
            sendWhereGranted(answered, skipped);
        }
        refuse(skipped.map(([id]) => id).filter((id) => !isBeingGrabbed(id)));
        const isSettled = (id: number): boolean =>
            !held.has(id) && !unanswered.some((later) => placesOrAbsorbs(later, id));

        const corrections = skipped.filter(([id]) => isSettled(id)).map(fromWire);
        if (corrections.length > 0 && !apply({ kind: 'move', groups: corrections })) return;
        const reasserted = reassert(answered, skipped, isSettled);
        if (corrections.length > 0 || reasserted) onChanged({ merged: false, removedGroupIds: [] });
    }

    function forgetPreviousHolders(grab: GrabMessage, skipped: readonly WireTransform[]): void {
        const refused = new Set(skipped.map(([id]) => id));
        changeHolds((next) => {
            for (const id of grab.groups) if (!refused.has(id)) next.delete(id);
        });
    }

    function sendWhereGranted(grab: GrabMessage, skipped: readonly WireTransform[]): void {
        const refused = new Set(skipped.map(([id]) => id));
        moves.add(grab.groups.filter((id) => held.has(id) && !refused.has(id)));
    }

    function reassert(
        answered: NumberedMessage,
        skipped: readonly WireTransform[],
        isSettled: (id: number) => boolean,
    ): boolean {
        const refused = new Set(skipped.map(([id]) => id));
        const placed = answered.t === 'commit' ? answered.groups : [];
        const groups = placed
            .filter(([id]) => !refused.has(id) && isSettled(id) && tryGetGroup(state, id))
            .map(fromWire);
        const granted = answered.raised.filter((id) => !refused.has(id));
        const raised = granted.length === 0
            ? []
            : [...granted, ...unanswered.flatMap((later) => later.raised)].filter((id) => tryGetGroup(state, id));
        if (groups.length === 0 && raised.length === 0) return false;

        return apply({ kind: 'commit', groups, merges: [], raised, released: [] });
    }

    function receiveSnapshot(snapshot: Incoming<'snapshot'>): void {
        you = snapshot.you;
        unanswered = unanswered.filter((message) => message.n > snapshot.acked);
        const ours = new Set(snapshot.holds.filter(([, color]) => color === you).map(([id]) => id));
        refuse([...held].filter((id) => !ours.has(id) && !isBeingGrabbed(id)));

        const kept = readGroupTransforms(state, [...ours]);
        if (!applyRoomTable(state, snapshot.groups)) {
            giveUp('snapshot');
            return;
        }
        const keptOnTable = kept.filter(({ id }) => tryGetGroup(state, id));
        tableEdits.applyRemote({ kind: 'move', groups: keptOnTable });
        setOrder(snapshot.order);
        awaitingSnapshot = false;
        missing = new Set(unanswered.filter(({ t }) => t === 'commit').map(({ n }) => n));
        holds = holdsOfOthers(snapshot.holds, you);
        players = [...snapshot.players];
        onHolds(new Map(holds));
        onPlayers(players, you);
        onChanged({ merged: true, removedGroupIds: [] });
        moves.add(keptOnTable.map(({ id }) => id).filter((id) => held.has(id)));
    }

    function apply(edit: TableEdit): boolean {
        if (!tableEdits.applyRemote(edit)) {
            resyncAfterFailure(edit.kind);
            return false;
        }
        if (changesTable(edit)) failedBefore = false;

        return true;
    }

    function resyncAfterFailure(cause: SyncFailure): void {
        if (failedBefore) {
            giveUp(cause);
            return;
        }
        failedBefore = true;
        reportRoom('resync', cause);
        requestSnapshot();
    }

    function requestSnapshot(): void {
        awaitingSnapshot = true;
        connection.send({ t: 'ready' });
    }

    function isBeingGrabbed(groupId: number): boolean {
        return unanswered.some((message) => message.t === 'grab' && message.groups.includes(groupId));
    }

    function refuse(groupIds: readonly number[]): void {
        if (groupIds.length === 0) return;
        for (const id of groupIds) held.delete(id);
        moves.drop(groupIds);
        if (held.size === 0) connection.setHolding(false);
        onRefused(groupIds);
    }

    function changeHolds(change: (next: Map<number, number>) => void): void {
        const next = new Map(holds);
        change(next);
        if (next.size === holds.size && [...next].every(([id, color]) => holds.get(id) === color)) return;
        holds = next;
        onHolds(new Map(holds));
    }

    return {
        receive: (message) => guarded(() => handle(message)),
        heldByOthers: (groupId) => holds.has(groupId),
        stop,
    };
}

export function holdsOfOthers(holds: readonly WireHold[], you: number): Map<number, number> {
    return new Map(holds.filter(([, color]) => color !== you));
}

function placesOrAbsorbs(message: NumberedMessage, groupId: number): boolean {
    if (message.t === 'grab') return message.groups.includes(groupId);

    return message.groups.some(([id]) => id === groupId) || message.merges.some(([from]) => from === groupId);
}

function changesTable(edit: TableEdit): boolean {
    if (edit.kind === 'hold') return false;

    return edit.groups.length > 0 || (edit.kind === 'commit' && edit.merges.length > 0);
}

export function toWire({ id, x, y, rotation }: GroupTransform): WireTransform {
    return [id, x, y, rotation];
}

function fromWire([id, x, y, rotation]: WireTransform): GroupTransform {
    return { id, x, y, rotation };
}
