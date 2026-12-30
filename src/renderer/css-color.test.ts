import { describe, expect, it } from 'vitest';
import { parseCssColor } from './css-color.js';

describe('parseCssColor', () => {
    it('parseCssColor reads rgb(), rgba() and #rrggbb', () => {
        expect(parseCssColor('rgb(8, 8, 8)')).toEqual([8 / 255, 8 / 255, 8 / 255, 1]);
        expect(parseCssColor('rgba(255, 0, 0, 0.5)')).toEqual([1, 0, 0, 0.5]);
        expect(parseCssColor('#336699')).toEqual([0x33 / 255, 0x66 / 255, 0x99 / 255, 1]);
    });

    it('reads color(srgb …) as produced for color-mix results', () => {
        expect(parseCssColor('color(srgb 1 0.5 0 / 0.9)')).toEqual([1, 0.5, 0, 0.9]);
    });

    it('returns null for unparseable values', () => {
        expect(parseCssColor('')).toBeNull();
        expect(parseCssColor('var(--x)')).toBeNull();
    });
});
