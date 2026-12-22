import { describe, it, expect } from 'vitest';
import notices from '../../THIRD-PARTY-NOTICES.md?raw';

function section(heading: string): string {
    const start = notices.indexOf(`\n## ${heading}\n`);
    expect(start).toBeGreaterThanOrEqual(0);
    const next = notices.indexOf('\n## ', start + 1);
    return notices.slice(start, next === -1 ? undefined : next);
}

describe('tool-icons third-party notices', () => {
    it('credits Lucide under its ISC license, because the icon shapes in tool-icons.ts come from it', () => {
        const lucide = section('Lucide icons');
        expect(lucide).toContain('src/ui/tool-icons.ts');
        expect(lucide).toContain('ISC License');
        expect(lucide).toContain('Lucide Icons and Contributors');
    });

    it('credits Feather under its MIT license, because some of the icons derive from it', () => {
        const lucide = section('Lucide icons');
        expect(lucide).toContain('Feather');
        expect(lucide).toContain('The MIT License (MIT)');
        expect(lucide).toContain('Cole Bemis');
    });
});
