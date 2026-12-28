import { digestMateGraph, indexMates, type MateIndex } from '../mate-graph.js';
import { parseClientMessage } from '../parse.js';
import {
    CLOSE,
    CLOSE_REASON,
    DEAD_CONNECTION_MS,
    MAX_PLAYERS,
    RATE_LIMIT,
    RATE_WINDOW_MS,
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
import { errorText } from './room-log.js';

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

export type StorageKey = 'puzzle' | 'table' | 'used';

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
    event: 'create' | 'connect' | 'refuse' | 'close' | 'expire' | 'fault';
    room?: string;
    color?: number;
    reason?: string;
    code?: number;
    detail?: string;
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
    usedAt: number;
}

interface Live {
    socket: RoomSocket;
    state: SocketState;
}

interface Rate {
    start: number;
    count: number;
}

function sameKey(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let difference = 0;
    for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);

    return difference === 0;
}

function isFinished(table: RoomTable): boolean {
    return table.groups.size === 1;
}

function send(socket: RoomSocket, message: ServerMessage): void {
    socket.send(JSON.stringify(message));
}

export class RoomCore {
    private readonly host: RoomHost;
    private loaded: Loaded | null = null;
    private readonly seen = new Map<number, number>();
    private readonly rates = new Map<number, Rate>();
    private faultLogged = false;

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

    async connect(invite: RoomInvite, accept: () => RoomSocket): Promise<CloseCode | null> {
        const refuse = (reason: string, code: CloseCode): CloseCode => {
            this.host.log({ event: 'refuse', room: invite.room, reason });

            return code;
        };
        const room = this.load();
        if (!room) return refuse(this.host.read('puzzle') === undefined ? 'unknown' : 'unreadable', CLOSE.gone);
        if (!sameKey(invite.key, room.puzzle.key)) return refuse('key', CLOSE.gone);
        const now = this.host.now();
        if (now >= this.lastUsed(room) + ROOM_LIFETIME_MS && !this.inUse(now)) {
            await this.expire(invite.room, 'lifetime');

            return CLOSE.gone;
        }

        this.sweep(room);
        const live = this.live();
        if (live.length >= MAX_PLAYERS) return refuse('full', CLOSE.full);

        const taken = new Set(live.map(({ state }) => state.color));
        let color = 0;
        while (taken.has(color)) color += 1;

        const socket = accept();
        socket.setState({ color, ready: false, at: now, n: 0, holds: [], left: false });
        this.use(room, now);
        this.host.log({ event: 'connect', room: invite.room, color });
        send(socket, { t: 'definition', definition: room.puzzle.definition, digest: room.puzzle.digest });

        return null;
    }

    message(socket: RoomSocket, data: string | ArrayBuffer): void {
        this.reporting('message', () => this.receive(socket, data));
    }

    closed(socket: RoomSocket, code: number): void {
        this.reporting('closed', () => {
            const room = this.load();
            if (room) this.end(room, socket, null, { code });
        });
    }

    failed(socket: RoomSocket, detail: string): void {
        this.reporting('failed', () => {
            const room = this.load();
            if (room) this.end(room, socket, null, { reason: 'failed', detail });
        });
    }

    async alarm(): Promise<void> {
        try {
            await this.expireOrRearm();
        } catch (thrown) {
            this.fault('alarm', thrown);
            throw thrown;
        }
    }

    private reporting(handler: string, action: () => void): void {
        try {
            action();
        } catch (thrown) {
            this.fault(handler, thrown);
            throw thrown;
        }
    }

    private fault(handler: string, thrown: unknown): void {
        if (this.faultLogged) return;
        this.faultLogged = true;
        const line: RoomLogLine = { event: 'fault', detail: handler, error: errorText(thrown) };
        if (this.loaded) line.room = this.loaded.puzzle.room;
        this.host.log(line);
    }

    private receive(socket: RoomSocket, data: string | ArrayBuffer): void {
        const state = socket.state();
        if (!state || state.left) return;
        const room = this.load();
        if (!room) {
            socket.close(CLOSE.gone, CLOSE_REASON[CLOSE.gone]);

            return;
        }

        const now = this.host.now();
        this.seen.set(state.color, now);
        if (this.tooFast(state.color, now)) {
            this.end(room, socket, CLOSE.tooFast);

            return;
        }
        const message = typeof data === 'string' ? parseClientMessage(data) : null;
        if (!message) {
            this.end(room, socket, CLOSE.invalid, { detail: typeof data === 'string' ? 'unparsed' : 'binary' });

            return;
        }
        this.sweep(room);
        if (message.t !== 'ready' && !state.ready) {
            this.end(room, socket, CLOSE.invalid, { detail: 'not-ready' });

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

    private async expireOrRearm(): Promise<void> {
        const stored = this.host.read('table') as StoredTable | undefined;
        if (!stored) return;
        const puzzle = this.host.read('puzzle') as StoredPuzzle | undefined;
        const room = this.load();
        const now = this.host.now();
        if (room && this.inUse(now)) {
            this.use(room, now);
            await this.host.setAlarm(now + ROOM_LIFETIME_MS);

            return;
        }

        const end = (room ? this.lastUsed(room) : stored.lastCommitAt) + ROOM_LIFETIME_MS;
        if (now < end && !(room && isFinished(room.table))) {
            await this.host.setAlarm(end);

            return;
        }

        await this.expire(puzzle?.room, now < end ? 'finished' : 'lifetime');
    }

    private lastUsed(room: Loaded): number {
        return Math.max(room.lastCommitAt, room.usedAt);
    }

    private use(room: Loaded, now: number): void {
        room.usedAt = now;
        this.host.write('used', now);
    }

    private inUse(now: number): boolean {
        return this.live().some((other) => now - this.lastSeen(other) <= DEAD_CONNECTION_MS);
    }

    private async expire(room: string | undefined, reason: 'finished' | 'lifetime'): Promise<void> {
        this.host.log({ event: 'expire', room, reason });
        for (const socket of this.host.sockets()) socket.close(CLOSE.gone, CLOSE_REASON[CLOSE.gone]);
        await this.host.deleteAll();
        this.loaded = null;
        this.seen.clear();
        this.rates.clear();
    }

    private tooFast(color: number, now: number): boolean {
        const rate = this.rates.get(color);
        if (!rate || now - rate.start >= RATE_WINDOW_MS) {
            this.rates.set(color, { start: now, count: 1 });

            return false;
        }
        rate.count += 1;

        return rate.count > RATE_LIMIT;
    }

    private sweep(room: Loaded): void {
        const now = this.host.now();
        for (const other of this.live()) {
            if (now - this.lastSeen(other) > DEAD_CONNECTION_MS) this.end(room, other.socket, CLOSE.timeout);
        }
    }

    private load(): Loaded | null {
        if (this.loaded) return this.loaded;
        const puzzle = this.host.read('puzzle') as StoredPuzzle | undefined;
        const stored = this.host.read('table') as StoredTable | undefined;
        if (!puzzle || !stored) return null;
        const mates = indexMates(puzzle.mates);
        const table = parseTable(stored.groups, stored.order, mates);
        if (!table) return null;
        const used = this.host.read('used');
        this.loaded = {
            puzzle,
            mates,
            table,
            lastCommitAt: stored.lastCommitAt,
            usedAt: typeof used === 'number' ? used : 0,
        };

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

    private end(
        room: Loaded,
        socket: RoomSocket,
        code: CloseCode | null,
        how: Pick<RoomLogLine, 'reason' | 'code' | 'detail'> = {},
    ): void {
        const state = socket.state();
        if (!state || state.left) return;
        socket.setState({ ...state, left: true, ready: false, holds: [] });
        this.release(room, state);
        if (state.ready) {
            for (const other of this.others(state.color)) send(other.socket, { t: 'left', color: state.color });
        }
        this.seen.delete(state.color);
        this.rates.delete(state.color);
        if (isFinished(room.table) && this.live().length === 0) void this.host.setAlarm(this.host.now());

        const reason = code === null ? 'left' : CLOSE_REASON[code];
        this.host.log({ event: 'close', room: room.puzzle.room, color: state.color, reason, ...how });
        if (code !== null) socket.close(code, reason);
    }
}
