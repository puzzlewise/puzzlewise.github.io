import { describe, expect, it } from 'vitest';
import {
    CLOSE,
    DEAD_CONNECTION_MS,
    RATE_LIMIT,
    RATE_WINDOW_MS,
    ROOM_LIFETIME_MS,
    STALE_HOLD_MS,
    type ClientMessage,
    type MateGraph,
} from '../protocol.js';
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
        core.closed(host.all[1], 1000);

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

describe('leaving', () => {
    it('releases the holds where they last stood and tells the others once', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'move', groups: [[1, 55, 66, 0]] });
        b.take();
        const writes = host.writes;

        a.hangUp();
        core.closed(a, 1000);
        core.closed(a, 1000);

        expect(b.take()).toEqual([
            { t: 'commit', by: 0, groups: [[1, 55, 66, 0]], merges: [], raised: [], released: [1] },
            { t: 'left', color: 0 },
        ]);
        expect(host.writes).toBe(writes + 1);
        expect(host.read('table')).toMatchObject({ groups: expect.arrayContaining([[1, 55, 66, 0, [1]]]) });
    });

    it('says nothing when a connection that never sent ready leaves', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await connect(core, host);

        b.hangUp();
        core.closed(b, 1000);

        expect(a.take()).toEqual([]);
    });

    it('treats a connection that failed like one that left', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        b.take();

        a.hangUp();
        core.failed(a, 'the connection was lost');

        expect(b.take()).toEqual([
            { t: 'commit', by: 0, groups: [[1, 10, 0, 0]], merges: [], raised: [], released: [1] },
            { t: 'left', color: 0 },
        ]);
    });

    it('logs how each connection ended', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        const c = await join(core, host);

        a.hangUp();
        core.closed(a, 1001);
        core.message(b, 'not json');
        core.closed(b, 4400);
        c.hangUp();
        core.failed(c, 'the connection was lost');

        expect(host.logs.slice(-3)).toEqual([
            { event: 'close', room: INVITE.room, color: 0, reason: 'left', code: 1001 },
            { event: 'close', room: INVITE.room, color: 1, reason: 'invalid', detail: 'unparsed' },
            { event: 'close', room: INVITE.room, color: 2, reason: 'failed', detail: 'the connection was lost' },
        ]);
    });

    it('logs which fault closed a connection as invalid', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        const c = await connect(core, host);

        core.message(a, 'not json');
        core.message(b, new ArrayBuffer(1));
        send(core, c, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(host.logs.slice(-3).map((line) => [line.reason, line.detail])).toEqual([
            ['invalid', 'unparsed'],
            ['invalid', 'binary'],
            ['invalid', 'not-ready'],
        ]);
    });
});

describe('a connection that vanished', () => {
    it('is dropped after 30 s of silence when anyone else sends a message', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        b.take();
        host.advance(DEAD_CONNECTION_MS + 1);

        send(core, b, { t: 'ready' });

        expect(a.closedWith).toEqual({ code: CLOSE.timeout, reason: 'timeout' });
        expect(b.take()).toEqual([
            { t: 'commit', by: 0, groups: [[1, 10, 0, 0]], merges: [], raised: [], released: [1] },
            { t: 'left', color: 0 },
            expect.objectContaining({ t: 'snapshot', players: [1], holds: [] }),
        ]);
    });

    it('is dropped when a new connection arrives, which takes its place', async () => {
        const { host, core } = await room();
        for (let i = 0; i < 8; i++) await join(core, host);
        host.advance(DEAD_CONNECTION_MS + 1);
        for (const socket of host.all.slice(1)) socket.pingAt = host.time;

        const ninth = await connect(core, host);

        expect(host.all[0].closedWith).toEqual({ code: CLOSE.timeout, reason: 'timeout' });
        expect(ninth.state()?.color).toBe(0);
    });

    it('stays while its pings keep arriving', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        host.advance(20_000);
        a.pingAt = host.time;
        host.advance(20_000);

        send(core, b, { t: 'ready' });

        expect(a.closedWith).toBeNull();
    });
});

describe('abuse', () => {
    it('closes a connection that sends more than 60 messages in 2 s and releases its holds', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });

        for (let i = 0; i < RATE_LIMIT; i++) send(core, a, { t: 'move', groups: [[1, i, 0, 0]] });

        expect(a.closedWith).toEqual({ code: CLOSE.tooFast, reason: 'too-fast' });
        expect(b.take().slice(-2)).toEqual([
            expect.objectContaining({ t: 'commit', by: 0, released: [1] }),
            { t: 'left', color: 0 },
        ]);
    });

    it('lets a connection carry on once the window has passed', async () => {
        const { host, core } = await room();
        const a = await join(core, host);

        for (let i = 0; i < RATE_LIMIT - 5; i++) send(core, a, { t: 'ready' });
        host.advance(RATE_WINDOW_MS);
        for (let i = 0; i < RATE_LIMIT - 5; i++) send(core, a, { t: 'ready' });

        expect(a.closedWith).toBeNull();
    });

    it('does not count a closed connection against the next one given its color', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        for (let i = 0; i <= RATE_LIMIT; i++) send(core, a, { t: 'ready' });
        expect(a.closedWith).toEqual({ code: CLOSE.tooFast, reason: 'too-fast' });

        const b = await join(core, host);

        expect(b.state()?.color).toBe(0);
        expect(b.closedWith).toBeNull();
    });

    it('ignores a message from a connection it has already closed', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        core.message(a, 'not json');
        b.take();

        send(core, a, { t: 'ready' });

        expect(b.take()).toEqual([]);
        expect(a.state()?.ready).toBe(false);
    });

    const HOSTILE: [string, string | ArrayBuffer][] = [
        ['a binary frame', new ArrayBuffer(8)],
        ['text that is not JSON', '{'],
        ['an unknown message', '{"t":"keepalive"}'],
        ['a number too large to be finite', '{"t":"move","groups":[[1,1e400,0,0]]}'],
    ];

    it.each(HOSTILE)('closes only the sender of %s', async (_name, frame) => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        core.message(a, frame);

        expect(a.closedWith).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
        b.take();
        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });
        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [] }]);
    });
});

describe('expiry', () => {
    const QUARTER = ROOM_LIFETIME_MS / 4;

    it('comes 48 hours after a room was last used', () => {
        expect(ROOM_LIFETIME_MS).toBe(48 * 60 * 60 * 1000);
    });

    it('re-arms the alarm when there was a commit since it was set', async () => {
        const { host, core } = await room();
        const created = host.time;
        const a = await join(core, host);
        host.advance(QUARTER);
        send(core, a, { t: 'commit', n: 1, groups: [[1, 5, 6, 0]], merges: [], raised: [] });
        host.advance(3 * QUARTER);

        await core.alarm();

        expect(host.alarmAt).toBe(created + QUARTER + ROOM_LIFETIME_MS);
        expect(host.read('puzzle')).toBeDefined();
    });

    it('re-arms the alarm when someone connected since it was set, also on a rebuilt object', async () => {
        const { host, core } = await room();
        const created = host.time;
        host.advance(QUARTER);
        const a = await join(core, host);
        a.hangUp();
        core.closed(a, 1000);
        host.advance(3 * QUARTER);

        await new RoomCore(host).alarm();

        expect(host.alarmAt).toBe(created + QUARTER + ROOM_LIFETIME_MS);
        expect(host.read('puzzle')).toBeDefined();
    });

    it('keeps a room while a connected player keeps pinging, and deletes it once the pings stop', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        host.advance(ROOM_LIFETIME_MS);
        a.pingAt = host.time - 1_000;

        await core.alarm();

        expect(a.closedWith).toBeNull();
        expect(host.alarmAt).toBe(host.time + ROOM_LIFETIME_MS);

        host.advance(ROOM_LIFETIME_MS);
        await new RoomCore(host).alarm();

        expect(a.closedWith).toEqual({ code: CLOSE.gone, reason: 'gone' });
        expect(host.storage.size).toBe(0);
    });

    it('lets another player in while a connected player keeps pinging, even if the alarm is late', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        host.advance(ROOM_LIFETIME_MS);
        a.pingAt = host.time - 1_000;

        const b = await connect(core, host);

        expect(a.closedWith).toBeNull();
        expect(b.closedWith).toBeNull();
        expect(host.read('puzzle')).toBeDefined();
    });

    it('counts from the alarm that found a player pinging, so that player can leave and come back', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        host.advance(ROOM_LIFETIME_MS);
        a.pingAt = host.time - 1_000;
        await core.alarm();
        a.hangUp();
        host.advance(QUARTER);

        expect(await new RoomCore(host).connect(INVITE, () => host.open())).toBeNull();
    });

    it('deletes everything and closes the sockets once the lifetime has passed', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        host.advance(ROOM_LIFETIME_MS);

        await core.alarm();

        expect(a.closedWith).toEqual({ code: CLOSE.gone, reason: 'gone' });
        expect(host.storage.size).toBe(0);
        expect(host.alarmAt).toBeNull();
        expect(host.logs.slice(-1)).toEqual([{ event: 'expire', room: INVITE.room, reason: 'lifetime' }]);
        expect(await core.connect(INVITE, () => host.open())).toBe(CLOSE.gone);
    });

    it('treats a room past its lifetime as gone even if the alarm never ran', async () => {
        const { host, core } = await room();
        host.advance(ROOM_LIFETIME_MS);

        expect(await core.connect(INVITE, () => host.open())).toBe(CLOSE.gone);
        expect(host.storage.size).toBe(0);
        expect(host.logs.slice(-1)).toEqual([{ event: 'expire', room: INVITE.room, reason: 'lifetime' }]);
    });

    it('lets a player in when someone connected within the lifetime, even if the alarm never ran', async () => {
        const { host, core } = await room();
        host.advance(3 * QUARTER);
        const a = await join(core, host);
        a.hangUp();
        core.closed(a, 1000);
        host.advance(3 * QUARTER);

        expect(await new RoomCore(host).connect(INVITE, () => host.open())).toBeNull();
    });
});

describe('a finished room', () => {
    async function finished() {
        const { host, core } = await room(gridMates(2, 1));
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'commit', n: 1, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [] });

        return { host, core, a, b };
    }

    function leave(core: RoomCore, socket: FakeSocket): void {
        socket.hangUp();
        core.closed(socket, 1000);
    }

    it('is deleted as soon as the last player has left', async () => {
        const { host, core, a, b } = await finished();
        const armed = host.alarmAt;

        leave(core, b);
        expect(host.alarmAt).toBe(armed);

        leave(core, a);
        expect(host.alarmAt).toBe(host.time);

        const rebuilt = new RoomCore(host);
        await rebuilt.alarm();
        expect(host.storage.size).toBe(0);
        expect(host.logs.slice(-1)).toEqual([{ event: 'expire', room: INVITE.room, reason: 'finished' }]);
        expect(await rebuilt.connect(INVITE, () => host.open())).toBe(CLOSE.gone);
    });

    it('is deleted when the last player is dropped instead of leaving', async () => {
        const { host, core, a, b } = await finished();
        leave(core, b);

        core.message(a, 'not json');

        expect(host.alarmAt).toBe(host.time);
    });

    it('stays when a player comes back before it is deleted', async () => {
        const { host, core, a, b } = await finished();
        leave(core, a);
        leave(core, b);
        const c = await join(core, host);

        await core.alarm();

        expect(c.closedWith).toBeNull();
        expect(host.read('puzzle')).toBeDefined();
        expect(host.alarmAt).toBe(host.time + ROOM_LIFETIME_MS);
    });

    it('is deleted at the next alarm when the only connections left have gone silent', async () => {
        const { host, core, a, b } = await finished();
        host.advance(DEAD_CONNECTION_MS + 1);

        await core.alarm();

        expect(a.closedWith).toEqual({ code: CLOSE.gone, reason: 'gone' });
        expect(b.closedWith).toEqual({ code: CLOSE.gone, reason: 'gone' });
        expect(host.storage.size).toBe(0);
    });
});

describe('an unfinished room', () => {
    it('keeps its alarm when the last player leaves', async () => {
        const { host, core } = await room();
        const armed = host.alarmAt;
        const a = await join(core, host);

        a.hangUp();
        core.closed(a, 1000);

        expect(host.alarmAt).toBe(armed);
        expect(host.read('puzzle')).toBeDefined();
    });
});

describe('a handler that throws', () => {
    const HANDLERS: [string, (core: RoomCore, socket: FakeSocket) => void][] = [
        ['message', (core, socket) => core.message(socket, '{"t":"ready"}')],
        ['closed', (core, socket) => core.closed(socket, 1000)],
        ['failed', (core, socket) => core.failed(socket, 'lost')],
    ];

    function breakSocket(socket: FakeSocket, message: string): void {
        socket.state = () => {
            throw new Error(message);
        };
    }

    it.each(HANDLERS)('logs a fault with the room and the masked error from %s, and still throws', async (detail, call) => {
        const { host, core } = await room();
        const a = await join(core, host);
        breakSocket(a, `no state for ${INVITE.key}`);
        host.logs = [];

        expect(() => call(core, a)).toThrow('no state for');
        expect(host.logs).toEqual([{ event: 'fault', room: INVITE.room, detail, error: 'no state for REDACTED' }]);
    });

    it('logs a fault from the alarm and still throws, so the alarm is retried', async () => {
        const { host, core } = await room();
        host.advance(ROOM_LIFETIME_MS);
        host.deleteAll = () => Promise.reject(new Error('busy'));
        host.logs = [];

        await expect(core.alarm()).rejects.toThrow('busy');
        expect(host.logs.slice(-1)).toEqual([{ event: 'fault', room: INVITE.room, detail: 'alarm', error: 'busy' }]);
    });

    it('logs only the first fault for as long as the object stays in memory', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        breakSocket(a, 'no state');
        host.logs = [];

        expect(() => core.closed(a, 1000)).toThrow('no state');
        expect(() => core.closed(a, 1000)).toThrow('no state');
        expect(host.logs).toHaveLength(1);

        expect(() => new RoomCore(host).closed(a, 1000)).toThrow('no state');
        expect(host.logs).toHaveLength(2);
    });
});
