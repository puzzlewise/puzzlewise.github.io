import { describe, it, expect } from 'vitest';
import indexHtml from '../index.html?raw';

const CSP_META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi;

function cspContents(): string[] {
    return [...indexHtml.matchAll(CSP_META)].map((m) => m[1].replace(/\s+/g, ' ').trim());
}

function cspContent(): string {
    const all = cspContents();
    if (all.length !== 1) {
        throw new Error(`index.html has ${all.length} Content-Security-Policy meta tags, expected 1`);
    }
    return all[0];
}

function directiveSources(directive: string): string[] | null {
    const found = cspContent()
        .split(';')
        .map((d) => d.trim())
        .find((d) => d === directive || d.startsWith(`${directive} `));
    return found === undefined ? null : found.split(/\s+/).slice(1);
}

describe('index.html Content-Security-Policy', () => {
    it('declares exactly one CSP meta tag', () => {
        expect(cspContents()).toHaveLength(1);
    });

    it('allows exactly the two sources images come from, and no others', () => {
        expect(directiveSources('img-src')).toEqual([
            "'self'",
            'https://*.unsplash.com',
        ]);
    });

    it('declares an img-src directive', () => {
        expect(directiveSources('img-src')).not.toBeNull();
    });

    it("allows 'self' for the bundled images, icons and favicon", () => {
        expect(directiveSources('img-src')).toContain("'self'");
    });

    it('does not allow data: URLs', () => {
        expect(directiveSources('img-src')).not.toContain('data:');
    });

    it('allows Unsplash subdomains for puzzle images and picker thumbnails', () => {
        expect(directiveSources('img-src')).toContain('https://*.unsplash.com');
    });

    it('does not allow arbitrary https hosts', () => {
        const sources = directiveSources('img-src') ?? [];
        expect(sources).not.toContain('*');
        expect(sources).not.toContain('https:');
    });

    it('sets no default-src', () => {
        expect(directiveSources('default-src')).toBeNull();
    });
});
