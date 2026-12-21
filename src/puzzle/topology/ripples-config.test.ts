import { describe, it, expect } from 'vitest';
import { resolveRipplesConfig, RIPPLES_DEFAULTS } from './ripples-config.js';

describe('resolveRipplesConfig', () => {
    it('fills defaults', () => {
        expect(resolveRipplesConfig({ cols: 12, rows: 8 }))
            .toEqual({ cols: 12, rows: 8, centers: 2, spacing: 9, proportion: 1.875, seam: 1 });
        expect(resolveRipplesConfig(undefined))
            .toEqual({ cols: 1, rows: 1, centers: 2, spacing: 9, proportion: 1.875, seam: 1 });
    });
    it.each([
        [{ centers: 7 }, { centers: 3 }],
        [{ centers: 0 }, { centers: 1 }],
        [{ centers: 2.4 }, { centers: 2 }],
        [{ spacing: 8 }, { spacing: 9 }],
        [{ spacing: 9.9 }, { spacing: 9 }],
        [{ spacing: 2 }, { spacing: 3 }],
        [{ spacing: 1 }, { spacing: 3 }],
        [{ spacing: 99 }, { spacing: 15 }],
        [{ proportion: 0 }, { proportion: 1 }],
        [{ proportion: 50 }, { proportion: 3 }],
        [{ seam: -1 }, { seam: 0.5 }],
        [{ seam: 9 }, { seam: 2.5 }],
        [{ centers: Number.NaN, spacing: Infinity, proportion: 'wide', seam: null }, RIPPLES_DEFAULTS],
        [{ cols: 1e9, rows: -3 }, { cols: 64, rows: 1 }],
    ])('coerces %j', (input, expected) => {
        expect(resolveRipplesConfig(input)).toMatchObject(expected);
    });
});
