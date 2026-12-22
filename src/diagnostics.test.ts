import { describe, it, expect, vi, afterEach } from 'vitest';

describe('diagnostics gating', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('stays off in a production build served from /dev/, so warn is a local-loop signal only', async () => {
        vi.stubEnv('DEV', false);
        vi.stubEnv('PROD', true);
        vi.stubEnv('MODE', 'production');
        vi.stubEnv('BASE_URL', '/dev/');
        vi.resetModules();

        const { diagnostics } = await import('./diagnostics.js');

        expect(diagnostics.enabled).toBe(false);
    });

    it('is imported outside its module only as the log, so a deployed build has no way to turn it on', () => {
        const sources = import.meta.glob<string>(
            ['./**/*.ts', '!./**/*.test.ts', '!./test-helpers/**', '!./diagnostics.ts'],
            { query: '?raw', import: 'default', eager: true },
        );

        const clauses = Object.entries(sources).flatMap(([path, source]) => {
            const mentions = source.match(/\/diagnostics(\.[jt]s)?['"]/g)?.length ?? 0;
            const named = [...source.matchAll(/import\s+(type\s+)?(\{[^}]*\})\s+from\s+['"][./]+\/diagnostics(\.[jt]s)?['"]/g)];
            expect(named, path).toHaveLength(mentions);
            return named.filter((m) => m[1] === undefined).map((m) => m[2].replace(/\s+/g, ' '));
        });

        expect(new Set(clauses)).toEqual(new Set(['{ diagnostics }']));
    });
});
