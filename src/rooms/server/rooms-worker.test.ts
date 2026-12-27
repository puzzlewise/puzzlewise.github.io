import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';
import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite } from '../protocol.js';
import { createRequest, gridMates, singlesTable } from '../testing/room-fixtures.js';
import { createRoom, joinRoom } from '../testing/room-test-client.js';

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
});
