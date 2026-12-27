import { digestMateGraph, indexMates, type MateIndex } from '../mate-graph.js';
import { parseClientMessage } from '../parse.js';
import {
    CLOSE,
    CLOSE_REASON,
    MAX_PLAYERS,
    ROOM_LIFETIME_MS,
    STALE_HOLD_MS,
    type CloseCode,
    type CommitMessage,
    type CreateRequest,
    type GrabMessage,
    type MateGraph,
    type MoveMessage,
    type RoomInvite,
    type ServerMessage,
    type WireGroup,
} from '../protocol.js';
import { applyCommit, applyGrab, applyMove } from '../room-rules.js';
import { parseTable, tableToWire, transformOf, type RoomTable } from '../room-table.js';

export interface SocketState {
    color: number;
    ready: boolean;
    at: number;
    n: number;
    holds: number[];
    left: boolean;
}

export interface RoomSocket {
    state(): SocketState | null;
    setState(state: SocketState): void;
    send(text: string): void;
    close(code: number, reason: string): void;
    lastPingAt(): number | null;
}

export type StorageKey = 'puzzle' | 'table';

export interface RoomHost {
    now(): number;
    sockets(): RoomSocket[];
    read(key: StorageKey): unknown;
    write(key: StorageKey, value: unknown): void;
    setAlarm(at: number): Promise<void>;
    deleteAll(): Promise<void>;
    log(line: RoomLogLine): void;
}

export interface RoomLogLine {
    event: 'create' | 'connect' | 'refuse' | 'close' | 'expire';
    room?: string;
    color?: number;
    reason?: string;
    error?: string;
}

export interface StoredPuzzle {
    room: string;
    key: string;
    definition: string;
    mates: MateGraph;
    digest: string;
}

export interface StoredTable {
    groups: WireGroup[];
    order: number[];
    lastCommitAt: number;
}

interface Loaded {
    puzzle: StoredPuzzle;
    mates: MateIndex;
    table: RoomTable;
    lastCommitAt: number;
}

interface Live {
    socket: RoomSocket;
    state: SocketState;
}

function sameKey(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let difference = 0;
    for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);

    return difference === 0;
}

function send(socket: RoomSocket, message: ServerMessage): void {
    socket.send(JSON.stringify(message));
}

export class RoomCore {
    private readonly host: RoomHost;
    private loaded: Loaded | null = null;
    private readonly seen = new Map<number, number>();

    constructor(host: RoomHost) {
        this.host = host;
    }

    async create(invite: RoomInvite, request: CreateRequest): Promise<boolean> {
        if (this.host.read('puzzle') !== undefined) {
            this.host.log({ event: 'refuse', room: invite.room, reason: 'exists' });

            return false;
        }

        const now = this.host.now();
        const puzzle: StoredPuzzle = {
            room: invite.room,
            key: invite.key,
            definition: request.definition,
            mates: request.mates,
            digest: digestMateGraph(request.mates),
        };
        const table: StoredTable = { groups: request.groups, order: request.order, lastCommitAt: now };
        this.host.write('puzzle', puzzle);
        this.host.write('table', table);
        await this.host.setAlarm(now + ROOM_LIFETIME_MS);
        this.host.log({ event: 'create', room: invite.room });

        return true;
    }

    connect(invite: RoomInvite, accept: () => RoomSocket): Promise<CloseCode | null> {
        const refuse = (reason: string, code: CloseCode): Promise<CloseCode> => {
            this.host.log({ event: 'refuse', room: invite.room, reason });

            return Promise.resolve(code);
        };
        const room = this.load();
        if (!room) return refuse(this.host.read('puzzle') === undefined ? 'unknown' : 'unreadable', CLOSE.gone);
        if (!sameKey(invite.key, room.puzzle.key)) return refuse('key', CLOSE.gone);

        const live = this.live();
        if (live.length >= MAX_PLAYERS) return refuse('full', CLOSE.full);

        const taken = new Set(live.map(({ state }) => state.color));
        let color = 0;
        while (taken.has(color)) color += 1;

        const socket = accept();
        socket.setState({ color, ready: false, at: this.host.now(), n: 0, holds: [], left: false });
        this.host.log({ event: 'connect', room: invite.room, color });
        send(socket, { t: 'definition', definition: room.puzzle.definition, digest: room.puzzle.digest });

        return Promise.resolve(null);
    }

    message(socket: RoomSocket, data: string | ArrayBuffer): void {
        const state = socket.state();
        if (!state || state.left) return;
        const room = this.load();
        if (!room) {
            socket.close(CLOSE.gone, CLOSE_REASON[CLOSE.gone]);

            return;
        }

        this.seen.set(state.color, this.host.now());
        const message = typeof data === 'string' ? parseClientMessage(data) : null;
        if (!message) {
            this.end(room, socket, CLOSE.invalid);

            return;
        }
        if (message.t !== 'ready' && !state.ready) {
            this.end(room, socket, CLOSE.invalid);

            return;
        }

        switch (message.t) {
            case 'ready':
                this.ready(room, socket, state);
                break;
            case 'grab':
                this.grab(room, socket, state, message);
                break;
            case 'move':
                this.move(room, state, message);
                break;
            case 'commit':
                this.commit(room, socket, state, message);
                break;
        }
    }

    closed(socket: RoomSocket): void {
        const room = this.load();
        if (room) this.end(room, socket, null);
    }

    alarm(): Promise<void> {
        return Promise.resolve();
    }

    private load(): Loaded | null {
        if (this.loaded) return this.loaded;
        const puzzle = this.host.read('puzzle') as StoredPuzzle | undefined;
        const stored = this.host.read('table') as StoredTable | undefined;
        if (!puzzle || !stored) return null;
        const mates = indexMates(puzzle.mates);
        const table = parseTable(stored.groups, stored.order, mates);
        if (!table) return null;
        this.loaded = { puzzle, mates, table, lastCommitAt: stored.lastCommitAt };

        return this.loaded;
    }

    private store(room: Loaded): void {
        room.lastCommitAt = this.host.now();
        const table: StoredTable = { ...tableToWire(room.table), lastCommitAt: room.lastCommitAt };
        this.host.write('table', table);
    }

    private live(): Live[] {
        return this.host.sockets().flatMap((socket): Live[] => {
            const state = socket.state();

            return state && !state.left ? [{ socket, state }] : [];
        });
    }

    private others(color: number): Live[] {
        return this.live().filter((other) => other.state.ready && other.state.color !== color);
    }

    private holds(live: readonly Live[]): Map<number, number> {
        const holds = new Map<number, number>();
        for (const { state } of live) {
            for (const id of state.holds) holds.set(id, state.color);
        }

        return holds;
    }

    private lastSeen({ socket, state }: Live): number {
        return Math.max(state.at, socket.lastPingAt() ?? 0, this.seen.get(state.color) ?? 0);
    }

    private snapshot(room: Loaded, socket: RoomSocket): void {
        const state = socket.state();
        if (!state) return;
        const live = this.live();
        send(socket, {
            t: 'snapshot',
            acked: state.n,
            ...tableToWire(room.table),
            holds: [...this.holds(live)].sort((a, b) => a[0] - b[0]),
            players: live
                .filter((other) => other.state.ready)
                .map((other) => other.state.color)
                .sort((a, b) => a - b),
            you: state.color,
        });
    }

    private ready(room: Loaded, socket: RoomSocket, state: SocketState): void {
        socket.setState({ ...state, ready: true });
        this.snapshot(room, socket);
        if (state.ready) return;
        for (const other of this.others(state.color)) send(other.socket, { t: 'joined', color: state.color });
    }

    private grab(room: Loaded, socket: RoomSocket, state: SocketState, message: GrabMessage): void {
        const live = this.live();
        const now = this.host.now();
        const stale = new Set(
            live
                .filter((other) => other.state.color !== state.color && now - this.lastSeen(other) > STALE_HOLD_MS)
                .map((other) => other.state.color),
        );
        const result = applyGrab(room.table, this.holds(live), stale, state.color, message);
        if (!result) {
            socket.setState({ ...state, n: message.n });
            this.snapshot(room, socket);

            return;
        }

        socket.setState({ ...state, n: message.n, holds: [...new Set([...state.holds, ...result.granted])] });
        const taken = new Set(result.taken.map(([id]) => id));
        const losers = live.filter(
            (other) => other.state.color !== state.color && other.state.holds.some((id) => taken.has(id)),
        );
        for (const loser of losers) {
            loser.socket.setState({ ...loser.state, holds: loser.state.holds.filter((id) => !taken.has(id)) });
        }
        if (result.granted.length > 0) {
            for (const other of this.others(state.color)) {
                send(other.socket, { t: 'grab', by: state.color, groups: result.granted, raised: result.raised });
            }
        }
        for (const loser of losers) this.snapshot(room, loser.socket);
        send(socket, { t: 'ack', n: message.n, skipped: result.skipped });
    }

    private move(room: Loaded, state: SocketState, message: MoveMessage): void {
        const accepted = applyMove(room.table, this.holds(this.live()), state.color, message);
        if (accepted.length === 0) return;
        for (const other of this.others(state.color)) send(other.socket, { t: 'move', groups: accepted });
    }

    private commit(room: Loaded, socket: RoomSocket, state: SocketState, message: CommitMessage): void {
        const result = applyCommit(room.table, room.mates, this.holds(this.live()), state.color, message);
        socket.setState({ ...state, n: message.n, holds: [] });
        if (!result) {
            this.release(room, state);
            this.snapshot(room, socket);

            return;
        }

        this.store(room);
        for (const other of this.others(state.color)) {
            send(other.socket, {
                t: 'commit',
                by: state.color,
                groups: result.groups,
                merges: result.merges,
                raised: result.raised,
                released: state.holds,
            });
        }
        send(socket, { t: 'ack', n: message.n, skipped: result.skipped });
    }

    private release(room: Loaded, state: SocketState): void {
        if (state.holds.length === 0) return;
        this.store(room);
        const groups = state.holds.flatMap((id) => {
            const group = room.table.groups.get(id);

            return group ? [transformOf(group)] : [];
        });
        for (const other of this.others(state.color)) {
            send(other.socket, {
                t: 'commit',
                by: state.color,
                groups,
                merges: [],
                raised: [],
                released: state.holds,
            });
        }
    }

    private end(room: Loaded, socket: RoomSocket, code: CloseCode | null): void {
        const state = socket.state();
        if (!state || state.left) return;
        socket.setState({ ...state, left: true, ready: false, holds: [] });
        this.release(room, state);
        if (state.ready) {
            for (const other of this.others(state.color)) send(other.socket, { t: 'left', color: state.color });
        }
        this.seen.delete(state.color);

        const reason = code === null ? 'left' : CLOSE_REASON[code];
        this.host.log({ event: 'close', room: room.puzzle.room, color: state.color, reason });
        if (code !== null) socket.close(code, reason);
    }
}
