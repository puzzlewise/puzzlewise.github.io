import type { ServerMessage } from '../protocol.js';
import type { RoomHost, RoomLogLine, RoomSocket, SocketState, StorageKey } from '../server/room-core.js';

export class FakeSocket implements RoomSocket {
    sent: ServerMessage[] = [];
    closedWith: { code: number; reason: string } | null = null;
    pingAt: number | null = null;
    private current: SocketState | null = null;

    state(): SocketState | null {
        return structuredClone(this.current);
    }

    setState(state: SocketState): void {
        this.current = structuredClone(state);
    }

    send(text: string): void {
        if (this.closedWith) return;
        this.sent.push(JSON.parse(text) as ServerMessage);
    }

    close(code: number, reason: string): void {
        this.closedWith ??= { code, reason };
    }

    lastPingAt(): number | null {
        return this.pingAt;
    }

    take(): ServerMessage[] {
        const sent = this.sent;
        this.sent = [];

        return sent;
    }

    hangUp(): void {
        this.closedWith ??= { code: 1000, reason: '' };
    }
}

export class FakeRoomHost implements RoomHost {
    time = 1_000_000;
    storage = new Map<string, unknown>();
    writes = 0;
    alarmAt: number | null = null;
    logs: RoomLogLine[] = [];
    all: FakeSocket[] = [];

    now(): number {
        return this.time;
    }

    advance(ms: number): void {
        this.time += ms;
    }

    sockets(): FakeSocket[] {
        return this.all.filter((socket) => socket.closedWith === null);
    }

    read(key: StorageKey): unknown {
        return structuredClone(this.storage.get(key));
    }

    write(key: StorageKey, value: unknown): void {
        this.writes += 1;
        this.storage.set(key, structuredClone(value));
    }

    setAlarm(at: number): Promise<void> {
        this.alarmAt = at;

        return Promise.resolve();
    }

    deleteAll(): Promise<void> {
        this.storage.clear();
        this.alarmAt = null;

        return Promise.resolve();
    }

    log(line: RoomLogLine): void {
        this.logs.push({ ...line });
    }

    open(): FakeSocket {
        const socket = new FakeSocket();
        this.all.push(socket);

        return socket;
    }
}
