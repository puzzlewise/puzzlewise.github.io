import { expect } from 'vitest';
import type { RoomInvite } from '../protocol.js';
import { createRequest } from './room-fixtures.js';
import { createRoom, joinRoom } from './room-test-client.js';

export async function runSmoke(base: URL): Promise<void> {
    const response = await createRoom(base, createRequest());
    expect(response.status).toBe(201);
    const invite = (await response.json()) as RoomInvite;

    const a = (await joinRoom(base, invite)).client;
    const b = (await joinRoom(base, invite)).client;
    expect(await a.next()).toEqual({ t: 'joined', color: 1 });
    await a.ping();

    a.send({ t: 'commit', n: 1, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] });
    expect(await a.next()).toEqual({ t: 'ack', n: 1, skipped: [] });
    expect(await b.next()).toEqual({ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [] });

    a.close();
    expect(await b.next()).toEqual({ t: 'left', color: 0 });
    b.close();
}
