import { describe, expect, it } from 'vitest';
import { CLOSE, ROOM_LIFETIME_MS, STALE_HOLD_MS, type ClientMessage, type MateGraph } from '../protocol.js';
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

describe('grab', () => {
    it('acknowledges the sender and tells the others who holds what', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });

        expect(a.take()).toEqual([{ t: 'ack', n: 1, skipped: [] }]);
        expect(b.take()).toEqual([{ t: 'grab', by: 0, groups: [1], raised: [1] }]);
        expect(a.state()).toMatchObject({ holds: [1], n: 1 });
    });

    it('skips a group someone else holds and relays nothing', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });
        a.take();
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [1] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] }]);
        expect(a.take()).toEqual([]);
        expect(b.state()?.holds).toEqual([]);
    });

    it('adds a second grab to what the sender already holds', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });

        send(core, a, { t: 'grab', n: 2, groups: [2], raised: [] });

        expect(a.state()?.holds).toEqual([1, 2]);
    });

    it('relays only the groups it granted when a grab is granted in part', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [2], raised: [] });
        a.take();
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1, 2], raised: [] });

        expect(a.take()).toEqual([{ t: 'grab', by: 1, groups: [1], raised: [] }]);
        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[2, 20, 0, 0]] }]);
    });

    it('sends nothing to a connection that is not ready and leaves it out of the players', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await connect(core, host);

        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'ready' });

        expect(b.take()).toEqual([expect.objectContaining({ t: 'definition' })]);
        expect(a.take().slice(-1)).toEqual([expect.objectContaining({ t: 'snapshot', players: [0] })]);
    });

    it('answers a grab of an unknown group with a snapshot carrying its number', async () => {
        const { host, core } = await room();
        const a = await join(core, host);

        send(core, a, { t: 'grab', n: 4, groups: [99], raised: [] });

        expect(a.take()).toEqual([expect.objectContaining({ t: 'snapshot', acked: 4, holds: [] })]);
    });

    it('shows the holds and the raised order to a player who joins later', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });

        const c = await connect(core, host);
        c.take();
        send(core, c, { t: 'ready' });

        expect(c.take()).toEqual([expect.objectContaining({ t: 'snapshot', holds: [[1, 0]], order: [0, 2, 3, 4, 5, 1] })]);
    });
});

describe('move', () => {
    it('relays a held group to the others without storing anything', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        a.take();
        b.take();
        const writes = host.writes;

        send(core, a, { t: 'move', groups: [[1, 55, 66, 90]] });

        expect(b.take()).toEqual([{ t: 'move', groups: [[1, 55, 66, 90]] }]);
        expect(a.take()).toEqual([]);
        expect(host.writes).toBe(writes);
    });

    it('relays nothing for a group the sender does not hold', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        send(core, a, { t: 'move', groups: [[1, 55, 66, 90]] });

        expect(b.take()).toEqual([]);
    });
});

describe('commit', () => {
    it('stores once, releases the holds, relays and acknowledges', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });
        a.take();
        b.take();
        const writes = host.writes;

        send(core, a, { t: 'commit', n: 2, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] });

        expect(a.take()).toEqual([{ t: 'ack', n: 2, skipped: [] }]);
        expect(b.take()).toEqual([{ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [1] }]);
        expect(host.writes).toBe(writes + 1);
        expect(host.read('table')).toEqual({
            groups: [[0, 0, 0, 0, [0, 1]], [2, 20, 0, 0, [2]], [3, 30, 0, 0, [3]], [4, 40, 0, 0, [4]], [5, 50, 0, 0, [5]]],
            order: [2, 3, 4, 5, 0],
            lastCommitAt: host.time,
        });
        expect(a.state()).toMatchObject({ holds: [], n: 2 });
    });

    it('refuses an invalid merge, releases the holds where they stood and sends a snapshot', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'move', groups: [[1, 5, 6, 0]] });
        a.take();
        b.take();

        send(core, a, { t: 'commit', n: 2, groups: [[1, 7, 8, 0]], merges: [[1, 5]], raised: [] });

        expect(a.take()).toEqual([expect.objectContaining({ t: 'snapshot', acked: 2, holds: [] })]);
        expect(b.take()).toEqual([{ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [], raised: [], released: [1] }]);
        expect(host.read('table')).toMatchObject({ groups: expect.arrayContaining([[1, 5, 6, 0, [1]]]) });
    });

    it('tells the sender which groups it skipped and the others only what was applied', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, b, { t: 'grab', n: 1, groups: [2], raised: [] });
        a.take();
        b.take();

        send(core, a, { t: 'commit', n: 1, groups: [[2, 7, 8, 0], [3, 1, 1, 0]], merges: [], raised: [] });

        expect(a.take()).toEqual([{ t: 'ack', n: 1, skipped: [[2, 20, 0, 0]] }]);
        expect(b.take()).toEqual([{ t: 'commit', by: 0, groups: [[3, 1, 1, 0]], merges: [], raised: [], released: [] }]);
    });
});

describe('a hold whose holder went quiet', () => {
    it('can be taken after 15 s, and the previous holder is told', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        a.take();
        b.take();
        host.advance(STALE_HOLD_MS + 1);

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [1] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [] }]);
        expect(a.take()).toEqual([
            { t: 'grab', by: 1, groups: [1], raised: [1] },
            expect.objectContaining({ t: 'snapshot', holds: [[1, 1]] }),
        ]);
        expect(a.state()?.holds).toEqual([]);
    });

    it('leaves the previous holder the groups that were not taken', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1, 2], raised: [] });
        host.advance(STALE_HOLD_MS + 1);

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(a.state()?.holds).toEqual([2]);
        expect(b.state()?.holds).toEqual([1]);
    });

    it('stays with a holder whose pings keep arriving', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        host.advance(STALE_HOLD_MS + 1);
        a.pingAt = host.time - 1_000;
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] }]);
    });

    it('stays with a holder that keeps sending moves', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        host.advance(10_000);
        send(core, a, { t: 'move', groups: [[1, 11, 0, 0]] });
        host.advance(10_000);
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 11, 0, 0]] }]);
    });
});

describe('eviction mid-hold', () => {
    it('keeps the hold, relays the next move and lands the commit on a rebuilt object', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'move', groups: [[1, 55, 66, 0]] });
        a.take();
        b.take();
        const rebuilt = new RoomCore(host);

        send(rebuilt, b, { t: 'grab', n: 1, groups: [1], raised: [] });
        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] }]);

        send(rebuilt, a, { t: 'move', groups: [[1, 60, 70, 0]] });
        expect(b.take()).toEqual([{ t: 'move', groups: [[1, 60, 70, 0]] }]);

        send(rebuilt, a, { t: 'commit', n: 2, groups: [[1, 60, 70, 0]], merges: [], raised: [] });
        expect(a.take()).toEqual([{ t: 'ack', n: 2, skipped: [] }]);
        expect(host.read('table')).toMatchObject({ groups: expect.arrayContaining([[1, 60, 70, 0, [1]]]) });
    });
});
