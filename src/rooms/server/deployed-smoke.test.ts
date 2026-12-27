import process from 'node:process';
import { describe, it } from 'vitest';
import { runSmoke } from '../testing/room-smoke.js';

const BASE = process.env.ROOMS_SMOKE_URL;

describe.skipIf(!BASE)('the deployed room server', () => {
    it('creates a room and relays between two clients', async () => {
        await runSmoke(new URL(BASE ?? ''));
    }, 30_000);
});
