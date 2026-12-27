import { describe, expect, it } from 'vitest';
import wranglerSrc from '../../../wrangler.rooms.jsonc?raw';
import deploySrc from '../../../.github/workflows/deploy-rooms.yml?raw';
import ciSrc from '../../../.github/workflows/ci.yml?raw';

const config = JSON.parse(wranglerSrc.replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>;

describe('the room Worker config', () => {
    it('is a Worker of its own, entered through the server directory', () => {
        expect(config.name).toBe('puzzle-rooms');
        expect(config.main).toBe('src/rooms/server/rooms-worker.ts');
    });

    it('declares both classes as SQLite Durable Objects and binds them', () => {
        expect(config.exports).toEqual({
            Room: { type: 'durable-object', storage: 'sqlite' },
            RoomBudget: { type: 'durable-object', storage: 'sqlite' },
        });
        expect(config.durable_objects).toEqual({
            bindings: [
                { name: 'ROOMS', class_name: 'Room' },
                { name: 'BUDGET', class_name: 'RoomBudget' },
            ],
        });
        expect(config).not.toHaveProperty('migrations');
    });

    it('pins rooms to the EU and stores only the log lines the server writes itself', () => {
        expect(config.vars).toEqual({ ROOM_JURISDICTION: 'eu' });
        expect(config.observability).toEqual({ logs: { enabled: true, invocation_logs: false } });
    });

    it('is deployed by its own workflow when its sources change, tests and test support aside', () => {
        const watched = [...deploySrc.matchAll(/^\s*-\s*'([^']+)'/gm)].map((match) => match[1]);

        expect(watched).toEqual([
            'src/rooms/**',
            '!src/rooms/**/*.test.ts',
            '!src/rooms/testing/**',
            'wrangler.rooms.jsonc',
            '.github/workflows/deploy-rooms.yml',
        ]);
        expect(deploySrc).toContain('npm exec --no-install wrangler -- deploy -c wrangler.rooms.jsonc');
    });

    it('is dry-run on every pull request', () => {
        expect(ciSrc).toContain('npm exec --no-install wrangler -- deploy --dry-run -c wrangler.rooms.jsonc');
    });
});
