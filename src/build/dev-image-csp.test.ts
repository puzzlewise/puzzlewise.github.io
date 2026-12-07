import { describe, it, expect } from 'vitest';
import indexHtml from '../../index.html?raw';
import { relaxImageCspForDev } from './dev-image-csp.js';

const CSP_META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi;

describe('relaxImageCspForDev', () => {
    it('opens img-src to any https host in the one CSP meta tag', () => {
        const contents = [...relaxImageCspForDev(indexHtml).matchAll(CSP_META)].map((m) => m[1]);

        expect(contents).toEqual(["img-src 'self' https:"]);
    });

    it('throws when the production directive is missing', () => {
        expect(() => relaxImageCspForDev('<html><head></head></html>')).toThrow();
    });
});
