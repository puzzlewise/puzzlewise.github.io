import { describe, it, expect } from 'vitest';
import {
    getBaseCutGenerator,
    getTabGenerator,
    listBaseCutGeneratorIds,
    listTabGeneratorIds,
} from './generator-registry.js';

describe('generator-registry', () => {
    it('has the sine base-cut generator pre-registered', () => {
        expect(getBaseCutGenerator('sine').id).toBe('sine');
    });

    it('has the classic tab generator pre-registered', () => {
        expect(getTabGenerator('classic').id).toBe('classic');
    });

    it('throws on unknown base-cut id', () => {
        expect(() => getBaseCutGenerator('not-a-real-id')).toThrow(/unknown/i);
    });

    it('throws on unknown tab id', () => {
        expect(() => getTabGenerator('not-a-real-id')).toThrow(/unknown/i);
    });

    it('listBaseCutGeneratorIds returns at least "sine"', () => {
        expect(listBaseCutGeneratorIds()).toContain('sine');
    });

    it('listTabGeneratorIds returns at least "classic"', () => {
        expect(listTabGeneratorIds()).toContain('classic');
    });

    it('lets only the sine base cut opt into borderless because the strip pass needs a hole-free convex rectangular grid', () => {
        const optedIn = listBaseCutGeneratorIds().filter(id => getBaseCutGenerator(id).supportsBorderless === true);
        expect(optedIn).toEqual(['sine']);
    });

    it('resolves the traced tab generator', () => {
        expect(getTabGenerator('traced').id).toBe('traced');
    });

    it('lists traced among the registered tab generators', () => {
        expect(listTabGeneratorIds()).toContain('traced');
    });

    const PIECE_COUNT_EXEMPT = ['ripples', 'triangular', 'venn'];

    it('every registered base cut returns an expected piece count or is listed exempt', () => {
        const config = {
            cols: 4, rows: 3,
            leftCenter: { x: 150, y: 150 }, leftRadius: 80,
            rightCenter: { x: 250, y: 150 }, rightRadius: 80,
        };
        const undeclared = listBaseCutGeneratorIds()
            .filter(id => getBaseCutGenerator(id)
                .generate({ width: 400, height: 300 }, () => 0.5, config).expectedPieceCount === undefined)
            .sort();

        expect(undeclared).toEqual(PIECE_COUNT_EXEMPT);
    });
});
