import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

function typesOf(config: string): string[] | null {
    const match = /"types":\s*(\[[^\]]*\])/.exec(readFileSync(config, 'utf8'));
    return match ? (JSON.parse(match[1]) as string[]) : null;
}

describe('type surface', () => {
    it('lists the app types explicitly and leaves Node out, so the Node types dependencies install cannot typecheck in client code', () => {
        const types = typesOf('tsconfig.json');

        expect(types).not.toBeNull();
        expect(types).not.toContain('node');
    });

    it('leaves Node types out of the service worker config too', () => {
        expect(typesOf('tsconfig.sw.json') ?? []).not.toContain('node');
    });
});
