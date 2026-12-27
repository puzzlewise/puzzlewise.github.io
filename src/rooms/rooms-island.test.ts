import { describe, expect, it } from 'vitest';

describe('the rooms island', () => {
    const SOURCES = import.meta.glob('/src/**/*.ts', {
        query: '?raw',
        import: 'default',
        eager: true,
    }) as Record<string, string>;

    const ISLAND = Object.entries(SOURCES).filter(
        ([path]) =>
            path.startsWith('/src/rooms/') &&
            !path.endsWith('.test.ts') &&
            !path.startsWith('/src/rooms/testing/'),
    );

    function specifiersIn(source: string): string[] {
        return [
            ...source.matchAll(
                /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g,
            ),
        ].map((match) => match[1]);
    }

    it('has sources to scan', () => {
        expect(ISLAND.map(([path]) => path)).toContain('/src/rooms/mate-graph.ts');
    });

    it('imports only from inside src/rooms', () => {
        const allowed = (path: string, specifier: string): boolean => {
            if (specifier === 'cloudflare:workers') return /\/server\/(?:room|budget)-object\.ts$/.test(path);
            if (specifier.includes('testing/')) return false;
            if (/^\.\/[\w-]+\.js$/.test(specifier)) return true;
            return path.startsWith('/src/rooms/server/') && /^\.\.\/[\w-]+\.js$/.test(specifier);
        };
        const escaping = ISLAND.flatMap(([path, source]) =>
            specifiersIn(source).filter((s) => !allowed(path, s)).map((s) => `${path} -> ${s}`),
        );

        expect(escaping).toEqual([]);
    });

    it('reaches for no browser-only global', () => {
        const hits = ISLAND.flatMap(([path, source]) =>
            (source.match(/\b(?:document|window|localStorage|sessionStorage|navigator)\s*[.[]/g) ?? [])
                .map((hit) => `${path} -> ${hit}`),
        );

        expect(hits).toEqual([]);
    });

    it('uses no timer and accepts a socket only in the Worker entry', () => {
        const hits = ISLAND.flatMap(([path, source]) => [
            ...(source.match(/\bset(?:Timeout|Interval)\s*\(/g) ?? []),
            ...(path.endsWith('/server/rooms-worker.ts') ? [] : source.match(/\.accept\s*\(/g) ?? []),
        ].map((hit) => `${path} -> ${hit}`));

        expect(hits).toEqual([]);
    });

    it('keeps the server and the test support out of the app', () => {
        const offenders = Object.entries(SOURCES)
            .filter(([path]) => !path.startsWith('/src/rooms/') && !path.endsWith('.test.ts'))
            .filter(([, source]) => specifiersIn(source).some((s) => /(^|\/)rooms\/(?:server|testing)\//.test(s)))
            .map(([path]) => path);

        expect(offenders).toEqual([]);
    });
});
