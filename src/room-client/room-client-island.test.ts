import { describe, expect, it } from 'vitest';

describe('the room client island', () => {
    const SOURCES = Object.entries(import.meta.glob('/src/**/*.ts', {
        query: '?raw',
        import: 'default',
        eager: true,
    }) as Record<string, string>).filter(([path]) => !path.endsWith('.test.ts'));

    const INSIDE = SOURCES.filter(([path]) => path.startsWith('/src/room-client/'));
    const OUTSIDE = SOURCES.filter(([path]) => !path.startsWith('/src/room-client/'));

    function importers(sources: [string, string][], pattern: RegExp): string[] {
        return sources.flatMap(([path, source]) => [...source.matchAll(pattern)].map(() => path));
    }

    it('has sources to scan', () => {
        expect(INSIDE.map(([path]) => path)).toContain('/src/room-client/open-room.ts');
        expect(OUTSIDE.map(([path]) => path)).toContain('/src/app/bootstrap.ts');
    });

    it('is not part of what a solo player loads', () => {
        expect(importers(OUTSIDE, /\b(?:from|import)\s*['"][^'"]*room-client\//g)).toEqual([]);
    });

    it('is loaded on demand from one place', () => {
        expect(importers(OUTSIDE, /\bimport\s*\(\s*['"][^'"]*room-client\//g)).toEqual(['/src/app/bootstrap.ts']);
    });

    it('takes only the shared rules from the room server, its own tests aside', () => {
        expect(importers(INSIDE, /['"][^'"]*rooms\/(?:server|testing)\//g)).toEqual([]);
    });
});
