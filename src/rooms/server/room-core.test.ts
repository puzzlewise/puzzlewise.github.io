import { describe, expect, it } from 'vitest';
import { CLOSE, ROOM_LIFETIME_MS, type ClientMessage, type MateGraph } from '../protocol.js';
import { FakeRoomHost, type FakeSocket } from '../testing/fake-room-host.js';
import { createRequest, gridMates, singlesTable } from '../testing/room-fixtures.js';
import { RoomCore } from './room-core.js';

const DIGEST = '2c9aafd63ada1283';
const TABLE = singlesTable(gridMates(3, 2));
const INVITE = { room: '0123456789abcdef', key: 'ab'.repeat(16) };

async function room(mates: MateGraph = gridMates(3, 2)) {
    const host = new FakeRoomHost();
    const core = new RoomCore(host);
    await core.create(INVITE, createRequest(mates));
    return { host, core };
}

async function connect(core: RoomCore, host: FakeRoomHost): Promise<FakeSocket> {
    let socket: FakeSocket | undefined;
    expect(await core.connect(INVITE, () => (socket = host.open()))).toBeNull();
    return socket!;
}

function send(core: RoomCore, socket: FakeSocket, message: ClientMessage): void {
    core.message(socket, JSON.stringify(message));
}

async function join(core: RoomCore, host: FakeRoomHost): Promise<FakeSocket> {
    const socket = await connect(core, host);
    send(core, socket, { t: 'ready' });
    for (const each of host.all) each.take();
    return socket;
}

describe('creating a room', () => {
    it('stores the puzzle and the table and arms the expiry alarm', async () => {
        const { host } = await room();

        expect(host.read('puzzle')).toEqual({
            ...INVITE,
            definition: 'definition-for-tests',
            mates: gridMates(3, 2),
            digest: DIGEST,
        });
        expect(host.read('table')).toEqual({ ...TABLE, lastCommitAt: host.time });
        expect(host.alarmAt).toBe(host.time + ROOM_LIFETIME_MS);
    });

    it('refuses to create over an existing room', async () => {
        const { host, core } = await room();
        const writes = host.writes;

        expect(await core.create(INVITE, createRequest(gridMates(2, 2)))).toBe(false);
        expect(host.writes).toBe(writes);
    });
});

describe('connecting', () => {
    it('refuses a room that was never created without accepting the socket', async () => {
        const host = new FakeRoomHost();

        expect(await new RoomCore(host).connect(INVITE, () => host.open())).toBe(CLOSE.gone);
        expect(host.all).toHaveLength(0);
    });

    it('refuses a wrong key exactly like a room that was never created', async () => {
        const { host, core } = await room();
        const wrong = ['', INVITE.key.slice(1), `${INVITE.key.slice(0, 31)}0`, INVITE.key.toUpperCase()];

        for (const key of wrong) {
            expect(await core.connect({ ...INVITE, key }, () => host.open())).toBe(CLOSE.gone);
        }
        expect(host.all).toHaveLength(0);
    });

    it('answers for a stored room it cannot read as for a missing one, and logs the difference', async () => {
        const { host } = await room();
        host.write('table', { groups: [], order: [], lastCommitAt: host.time });

        expect(await new RoomCore(host).connect(INVITE, () => host.open())).toBe(CLOSE.gone);
        expect(host.logs.slice(-1)).toEqual([{ event: 'refuse', room: INVITE.room, reason: 'unreadable' }]);
    });

    it('sends the definition and its digest, and keeps the connection state on the socket', async () => {
        const { host, core } = await room();
        const socket = await connect(core, host);

        expect(socket.take()).toEqual([{ t: 'definition', definition: 'definition-for-tests', digest: DIGEST }]);
        expect(socket.state()).toEqual({ color: 0, ready: false, at: host.time, n: 0, holds: [], left: false });
    });

    it('answers ready with a snapshot and tells the others', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await connect(core, host);
        b.take();

        send(core, b, { t: 'ready' });

        expect(b.take()).toEqual([{ t: 'snapshot', acked: 0, ...TABLE, holds: [], players: [0, 1], you: 1 }]);
        expect(a.take()).toEqual([{ t: 'joined', color: 1 }]);
    });

    it('answers a repeated ready with a fresh snapshot and no second announcement', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        send(core, b, { t: 'ready' });

        expect(b.take()).toEqual([expect.objectContaining({ t: 'snapshot', you: 1 })]);
        expect(a.take()).toEqual([]);
    });

    it('gives each connection the lowest free color and reuses one that was given up', async () => {
        const { host, core } = await room();
        const color = async () => (await join(core, host)).state()?.color;
        expect([await color(), await color(), await color()]).toEqual([0, 1, 2]);

        host.all[1].hangUp();
        core.closed(host.all[1]);

        expect(await color()).toBe(1);
    });

    it('turns the ninth connection away, counting the ones that have not sent ready', async () => {
        const { host, core } = await room();
        for (let i = 0; i < 8; i++) await connect(core, host);

        expect(await core.connect(INVITE, () => host.open())).toBe(CLOSE.full);
        expect(host.all).toHaveLength(8);
        expect(host.logs.slice(-1)).toEqual([{ event: 'refuse', room: INVITE.room, reason: 'full' }]);
    });

    it('closes a connection that sends an operation before ready', async () => {
        const { host, core } = await room();
        const socket = await connect(core, host);

        send(core, socket, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(socket.closedWith).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
    });

    it('serves a new connection from storage after the object was rebuilt', async () => {
        const { host, core } = await room();
        await join(core, host);
        const rebuilt = new RoomCore(host);

        const b = await connect(rebuilt, host);
        send(rebuilt, b, { t: 'ready' });

        expect(b.take()).toEqual([
            { t: 'definition', definition: 'definition-for-tests', digest: DIGEST },
            { t: 'snapshot', acked: 0, ...TABLE, holds: [], players: [0, 1], you: 1 },
        ]);
    });
});

describe('the log', () => {
    it('records the create and each connect by room id', async () => {
        const { host, core } = await room();
        await connect(core, host);

        expect(host.logs).toEqual([
            { event: 'create', room: INVITE.room },
            { event: 'connect', room: INVITE.room, color: 0 },
        ]);
    });

    it('records why a request was refused, and never a key', async () => {
        const { host, core } = await room();
        const empty = new FakeRoomHost();
        const wrong = { ...INVITE, key: 'cd'.repeat(16) };

        await core.create(INVITE, createRequest());
        await core.connect(wrong, () => host.open());
        await new RoomCore(empty).connect(INVITE, () => empty.open());

        expect(host.logs.slice(1)).toEqual([
            { event: 'refuse', room: INVITE.room, reason: 'exists' },
            { event: 'refuse', room: INVITE.room, reason: 'key' },
        ]);
        expect(empty.logs).toEqual([{ event: 'refuse', room: INVITE.room, reason: 'unknown' }]);
        const text = JSON.stringify([...host.logs, ...empty.logs]);
        expect(text).not.toContain(INVITE.key);
        expect(text).not.toContain(wrong.key);
    });
});
