import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';
import { digestMateGraph } from '../mate-graph.js';
import {
    CLOSE,
    MAX_CREATE_BYTES,
    MAX_MESSAGE_CHARS,
    PROTOCOL_VERSION,
    ROOM_ID_PATTERN,
    ROOM_KEY_PATTERN,
    STALE_HOLD_MS,
    type CreateRequest,
    type RoomInvite,
} from '../protocol.js';
import { REAL_PUZZLES, realPuzzle } from '../testing/real-puzzles.js';
import { createRequest, gridMates, singlesTable } from '../testing/room-fixtures.js';
import { runSmoke } from '../testing/room-smoke.js';
import { createRoom, joinRoom, openClient } from '../testing/room-test-client.js';
import { CREATES_PER_ADDRESS, DAILY_BUDGET, DAILY_CREATES } from './room-budget.js';

let server: ReturnType<typeof createTestHarness>;
let base: URL;

beforeAll(async () => {
    server = createTestHarness({
        workers: [{ configPath: 'wrangler.rooms.jsonc', vars: { ROOM_JURISDICTION: 'none' } }],
    });
    base = new URL((await server.listen()).url);
}, 30_000);

afterAll(async () => {
    await server.close();
});

describe('the room Worker on workerd', () => {
    it('creates a room and serves it to a joining client', async () => {
        const response = await createRoom(base, createRequest());

        expect(response.status).toBe(201);
        expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
        expect(response.headers.get('cache-control')).toBe('no-store');
        const invite = (await response.json()) as RoomInvite;
        expect(invite.room).toMatch(ROOM_ID_PATTERN);
        expect(invite.key).toMatch(ROOM_KEY_PATTERN);

        const { client, definition, snapshot } = await joinRoom(base, invite);
        expect(definition).toEqual({ t: 'definition', definition: 'definition-for-tests', digest: '2c9aafd63ada1283' });
        expect(snapshot).toEqual({
            t: 'snapshot',
            acked: 0,
            ...singlesTable(gridMates(3, 2)),
            holds: [],
            players: [0],
            you: 0,
        });
        client.close();
    });

    it('refuses a create from an origin that is not allowed', async () => {
        const response = await createRoom(base, createRequest(), { origin: 'https://example.com' });

        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: 'origin' });
        expect(response.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('answers 404 for a path it does not serve', async () => {
        const response = await fetch(new URL('/nope', base), { headers: { Origin: 'http://localhost:5173' } });

        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: 'not-found' });
    });

    let creates = 0;

    async function newRoom(request: CreateRequest = createRequest()): Promise<RoomInvite> {
        creates += 1;
        const response = await createRoom(base, request, { address: `198.51.100.${creates}` });
        expect(response.status).toBe(201);
        return (await response.json()) as RoomInvite;
    }

    it('relays a grab, a move and a commit between two clients', async () => {
        const room = await newRoom();
        const a = (await joinRoom(base, room)).client;
        const b = (await joinRoom(base, room)).client;
        expect(await a.next()).toEqual({ t: 'joined', color: 1 });

        a.send({ t: 'grab', n: 1, groups: [1], raised: [1] });
        expect(await a.next()).toEqual({ t: 'ack', n: 1, skipped: [] });
        expect(await b.next()).toEqual({ t: 'grab', by: 0, groups: [1], raised: [1] });

        a.send({ t: 'move', groups: [[1, 55, 66, 90]] });
        expect(await b.next()).toEqual({ t: 'move', groups: [[1, 55, 66, 90]] });

        a.send({ t: 'commit', n: 2, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] });
        expect(await a.next()).toEqual({ t: 'ack', n: 2, skipped: [] });
        expect(await b.next()).toEqual({ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [1] });
        a.close();
        b.close();
    });

    it('keeps holds and committed state when the object is evicted', async () => {
        const room = await newRoom();
        const a = (await joinRoom(base, room)).client;
        const b = (await joinRoom(base, room)).client;
        await a.next();
        a.send({ t: 'commit', n: 1, groups: [[2, 7, 8, 0]], merges: [], raised: [] });
        await a.next();
        await b.next();
        a.send({ t: 'grab', n: 2, groups: [1], raised: [] });
        await a.next();
        await b.next();

        await server.getWorker().evictDurableObject('ROOMS', { name: room.room, webSockets: 'hibernate' });

        b.send({ t: 'grab', n: 1, groups: [1], raised: [] });
        expect(await b.next()).toEqual({ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] });
        a.send({ t: 'move', groups: [[1, 60, 70, 0]] });
        expect(await b.next()).toEqual({ t: 'move', groups: [[1, 60, 70, 0]] });

        const late = await joinRoom(base, room);
        expect(late.snapshot).toMatchObject({ holds: [[1, 0]], players: [0, 1, 2], you: 2 });
        expect(late.snapshot.groups).toContainEqual([1, 60, 70, 0, [1]]);
        expect(late.snapshot.groups).toContainEqual([2, 7, 8, 0, [2]]);
        for (const client of [a, b, late.client]) client.close();
    });

    it('releases the holds of a client that closes', async () => {
        const room = await newRoom();
        const a = (await joinRoom(base, room)).client;
        const b = (await joinRoom(base, room)).client;
        await a.next();
        a.send({ t: 'grab', n: 1, groups: [1], raised: [] });
        await a.next();
        await b.next();

        a.close();

        expect(await b.next()).toEqual({ t: 'commit', by: 0, groups: [[1, 10, 0, 0]], merges: [], raised: [], released: [1] });
        expect(await b.next()).toEqual({ t: 'left', color: 0 });
        b.close();
    });

    it('turns the ninth client away', async () => {
        const room = await newRoom();
        const clients = [];
        for (let i = 0; i < 8; i++) clients.push(await openClient(base, room));

        const ninth = await openClient(base, room);

        expect(await ninth.closed()).toEqual({ code: CLOSE.full, reason: 'full' });
        for (const client of clients) client.close();
    });

    it('refuses an unknown room, a wrong or missing key, another protocol version and a foreign origin', async () => {
        const room = await newRoom();
        const gone = [
            { room: 'f'.repeat(16), key: room.key },
            { room: room.room, key: 'f'.repeat(32) },
            { room: room.room, key: room.key.slice(1) },
            { room: room.room, key: '' },
        ];
        for (const invite of gone) {
            const client = await openClient(base, invite);
            expect(await client.closed()).toEqual({ code: CLOSE.gone, reason: 'gone' });
        }

        const outdated = await openClient(base, room, { version: 2 });
        expect(await outdated.closed()).toEqual({ code: CLOSE.update, reason: 'update' });

        await expect(openClient(base, room, { origin: 'https://example.com' })).rejects.toThrow();

        const { client } = await joinRoom(base, room);
        client.close();
    });

    it('answers 400 on the socket route to a request that is not a WebSocket upgrade', async () => {
        const room = await newRoom();
        const url = new URL(`/rooms/${room.room}/socket`, base);
        url.searchParams.set('v', String(PROTOCOL_VERSION));
        url.searchParams.set('key', room.key);

        const response = await fetch(url, { headers: { Origin: 'http://localhost:5173' } });

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: 'invalid' });
    });

    it('closes only the sender of a hostile frame', async () => {
        const room = await newRoom();
        const a = (await joinRoom(base, room)).client;
        const b = (await joinRoom(base, room)).client;
        await a.next();

        a.sendRaw(new ArrayBuffer(8));
        expect(await a.closed()).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
        expect(await b.next()).toEqual({ t: 'left', color: 0 });

        const c = (await joinRoom(base, room)).client;
        expect(await b.next()).toEqual({ t: 'joined', color: 0 });
        c.sendRaw('x'.repeat(MAX_MESSAGE_CHARS + 1));
        expect(await c.closed()).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
        expect(await b.next()).toEqual({ t: 'left', color: 0 });

        b.send({ t: 'grab', n: 1, groups: [1], raised: [] });
        expect(await b.next()).toEqual({ t: 'ack', n: 1, skipped: [] });
        b.close();
    });

    it('answers a ping', async () => {
        const { client } = await joinRoom(base, await newRoom());

        await client.ping();
        client.close();
    });

    it('keeps a hold whose holder has only pinged since taking it', async () => {
        const room = await newRoom();
        const a = (await joinRoom(base, room)).client;
        const b = (await joinRoom(base, room)).client;
        await a.next();
        a.send({ t: 'grab', n: 1, groups: [1], raised: [] });
        await a.next();
        await b.next();

        for (let waited = 0; waited <= STALE_HOLD_MS; waited += 4_000) {
            await new Promise((resolve) => setTimeout(resolve, 4_000));
            await a.ping();
        }

        b.send({ t: 'grab', n: 1, groups: [1], raised: [] });
        expect(await b.next()).toEqual({ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] });
        a.close();
        b.close();
    }, 30_000);

    it('refuses creates that are invalid, outdated or too large', async () => {
        const cases: [unknown, number, string][] = [
            [{ ...createRequest(), groups: [[0, 0, 0, 0, [0]]], order: [0] }, 400, 'invalid'],
            [{ ...createRequest(), v: 2 }, 426, 'update'],
            ['x'.repeat(MAX_CREATE_BYTES + 1), 413, 'too-large'],
        ];

        for (const [body, status, error] of cases) {
            const response = await createRoom(base, body);
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({ error });
        }
    });

    it('creates and serves a real puzzle of more than 192 pieces', async () => {
        const { pieces, mates, groups, order } = await realPuzzle(REAL_PUZZLES[2].request);
        const room = await newRoom({ v: PROTOCOL_VERSION, definition: 'real', mates, groups, order });

        const { client, definition, snapshot } = await joinRoom(base, room);

        expect(definition.digest).toBe(digestMateGraph(mates));
        expect(snapshot.groups.flatMap((group) => group[4])).toHaveLength(pieces.length);
        client.close();
    });

    it('limits creates from one address', async () => {
        for (let i = 0; i < CREATES_PER_ADDRESS; i++) {
            expect((await createRoom(base, createRequest(), { address: '203.0.113.7' })).status).toBe(201);
        }

        const refused = await createRoom(base, createRequest(), { address: '203.0.113.7' });

        expect(refused.status).toBe(429);
        expect(await refused.json()).toEqual({ error: 'too-many' });
    });

    it('closes for the day when the budget object throws, for creates and for connects', async () => {
        const room = await newRoom();
        const storage = await server.getWorker().getDurableObjectStorage('BUDGET', { name: 'global' });
        await storage.exec('ALTER TABLE spent RENAME TO spent_away');

        try {
            const refused = await createRoom(base, createRequest());
            expect(refused.status).toBe(503);
            expect(await refused.json()).toEqual({ error: 'closed-today' });

            const client = await openClient(base, room);
            expect(await client.closed()).toEqual({ code: CLOSE.closedToday, reason: 'closed-today' });
        } finally {
            await storage.exec('ALTER TABLE spent_away RENAME TO spent');
        }
    });

    it('closes for the day at the budget, for creates and for connects', async () => {
        const room = await newRoom();
        const storage = await server.getWorker().getDurableObjectStorage('BUDGET', { name: 'global' });
        await storage.exec('UPDATE spent SET used = ?', DAILY_BUDGET);

        try {
            const refused = await createRoom(base, createRequest());
            expect(refused.status).toBe(503);
            expect(await refused.json()).toEqual({ error: 'closed-today' });

            const client = await openClient(base, room);
            expect(await client.closed()).toEqual({ code: CLOSE.closedToday, reason: 'closed-today' });
        } finally {
            await storage.exec('UPDATE spent SET used = 0');
        }
    });

    it('closes room creation at its own daily allowance while existing rooms stay open', async () => {
        const room = await newRoom();
        const storage = await server.getWorker().getDurableObjectStorage('BUDGET', { name: 'global' });
        await storage.exec('UPDATE spent SET creates = ?', DAILY_CREATES);

        try {
            const refused = await createRoom(base, createRequest());
            expect(refused.status).toBe(503);
            expect(await refused.json()).toEqual({ error: 'closed-today' });

            const { client } = await joinRoom(base, room);
            client.close();
        } finally {
            await storage.exec('UPDATE spent SET creates = 0');
        }
    });

    it('says in the log that a create was refused at the create allowance', async () => {
        const storage = await server.getWorker().getDurableObjectStorage('BUDGET', { name: 'global' });
        await storage.exec('UPDATE spent SET creates = ?', DAILY_CREATES);
        server.clearLogs();

        try {
            await createRoom(base, createRequest());

            await vi.waitFor(() => {
                const lines = server.getLogs().map((log) => log.message);
                expect(lines).toContainEqual(expect.stringContaining('create-allowance'));
            });
        } finally {
            await storage.exec('UPDATE spent SET creates = 0');
        }
    });

    it('says in the log which part of an invalid create was wrong', async () => {
        server.clearLogs();

        await createRoom(base, { ...createRequest(), groups: [[0, 0, 0, 0, [0]]], order: [0] });

        await vi.waitFor(() => {
            const lines = server.getLogs().map((log) => log.message);
            expect(lines).toContainEqual(expect.stringMatching(/invalid.*table/));
        });
    });

    it('deletes a finished room once everyone has left', async () => {
        const room = await newRoom(createRequest(gridMates(2, 1)));
        const a = (await joinRoom(base, room)).client;
        const b = (await joinRoom(base, room)).client;
        await a.next();
        a.send({ t: 'commit', n: 1, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [] });
        await a.next();
        await b.next();

        a.close();
        b.close();
        await a.closed();
        await b.closed();

        const probe = async (): Promise<number | null> => {
            const client = await openClient(base, room);
            const code = await Promise.race([
                client.closed().then((end) => end.code),
                client.next().then(
                    () => null,
                    () => null,
                ),
            ]);
            if (code === null) {
                client.close();
                await client.closed();
            }

            return code;
        };
        let code = await probe();
        for (let attempt = 0; attempt < 10 && code === null; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            code = await probe();
        }

        expect(code).toBe(CLOSE.gone);
    });

    it('passes the smoke scenario used against the deployed server', async () => {
        await runSmoke(base);
    });
});
