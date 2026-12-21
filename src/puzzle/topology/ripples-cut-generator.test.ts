import { describe, it, expect } from 'vitest';
import { createSeededRandom as seeded } from '../seeded-random.js';
import { buildDCEL } from './dcel.js';
import { getBaseCutGenerator } from './generator-registry.js';
import { generateRipples, MAX_TARGET_PIECES, ripplesCutGenerator } from './ripples-cut-generator.js';
import { HAZARD_ALLOWED_PX, layoutHazard } from './ripples-layout.js';
import { PUZZLE_SIZE_OPTIONS } from '../../game/puzzle-sizes.js';

const FRAME = { width: 1600, height: 1200 };

function countingRandom() {
    let calls = 0;
    const fn = () => { calls++; return 0.42; };
    return { fn, calls: () => calls };
}

describe('ripplesCutGenerator', () => {
    it('is registered under "ripples" without borderless or an expected count', () => {
        expect(getBaseCutGenerator('ripples')).toBe(ripplesCutGenerator);
        expect(ripplesCutGenerator.supportsBorderless).toBeFalsy();
        expect(ripplesCutGenerator.expectedPieceCount).toBeUndefined();
    });

    it('puts the four borders first', () => {
        const curves = ripplesCutGenerator.generate(FRAME, seeded(1), { cols: 12, rows: 8 });
        const ends = curves.slice(0, 4).map(c => [c.start, c.end]);
        expect(ends).toEqual([
            [{ x: 0, y: 0 }, { x: 1600, y: 0 }],
            [{ x: 1600, y: 0 }, { x: 1600, y: 1200 }],
            [{ x: 1600, y: 1200 }, { x: 0, y: 1200 }],
            [{ x: 0, y: 1200 }, { x: 0, y: 0 }],
        ]);
    });

    it.each([
        { cols: 6, rows: 4, centers: 1 },
        { cols: 12, rows: 8, centers: 2 },
        { cols: 16, rows: 12, centers: 3, spacing: 15, proportion: 3, seam: 2.5 },
        { cols: 64, rows: 64, centers: 'x' },
    ])('draws exactly once from the outer PRNG for %j', (config) => {
        const r = countingRandom();
        ripplesCutGenerator.generate(FRAME, r.fn, config);
        expect(r.calls()).toBe(1);
    });

    it('is deterministic', () => {
        const config = { cols: 12, rows: 8, centers: 3 };
        const a = ripplesCutGenerator.generate(FRAME, seeded(5), config).map(c => c.segments);
        const b = ripplesCutGenerator.generate(FRAME, seeded(5), config).map(c => c.segments);
        expect(a).toEqual(b);
    });

    it('keeps every curve end inside the frame', () => {
        for (const centers of [1, 2, 3]) {
            for (const c of ripplesCutGenerator.generate(FRAME, seeded(2), { cols: 12, rows: 8, centers })) {
                for (const p of [c.start, c.end]) {
                    expect(p.x).toBeGreaterThanOrEqual(-1e-6);
                    expect(p.x).toBeLessThanOrEqual(1600 + 1e-6);
                    expect(p.y).toBeGreaterThanOrEqual(-1e-6);
                    expect(p.y).toBeLessThanOrEqual(1200 + 1e-6);
                }
            }
        }
    });

    it.each([1, 2, 3, 4, 5, 6])('counts the faces the DCEL finds (seed %i)', (seed) => {
        for (const centers of [1, 2, 3]) {
            const { curves, pieceCount } = generateRipples(FRAME, seeded(seed), { cols: 12, rows: 8, centers });
            const faces = buildDCEL({ curves }).faces.filter(f => !f.isOuter);
            expect(faces).toHaveLength(pieceCount);
        }
    });

    it.each([
        [{ width: 720, height: 1080 }, 39598, { cols: 12, rows: 16, centers: 3 }],
        [{ width: 1080, height: 722 }, 542005208, { cols: 16, rows: 12, centers: 3 }],
        [{ width: 1080, height: 135 }, 387146578, { cols: 12, rows: 8, centers: 3 }],
    ])('settles on a layout whose rings stay clear of region corners (%j, seed %i)', (frame, seed, config) => {
        const { centers, bandWidth } = generateRipples(frame, seeded(seed), config);
        expect(layoutHazard(centers, bandWidth, frame)).toBeLessThanOrEqual(HAZARD_ALLOWED_PX);
    });

    it('lands near the requested count', () => {
        const { pieceCount } = generateRipples(FRAME, seeded(1), { cols: 12, rows: 8, centers: 2 });
        expect(Math.abs(pieceCount - 96)).toBeLessThanOrEqual(10);
    });
});

describe('ripples target piece cap', () => {
    it('stays above the largest dialog puzzle so the cap never changes a real puzzle', () => {
        const largestDialogPuzzle = Math.max(...PUZZLE_SIZE_OPTIONS.map(option => option.pieceCount));
        expect(MAX_TARGET_PIECES).toBeGreaterThan(largestDialogPuzzle);
    });
});

describe('ripples against crafted input', () => {
    const hostileConfigs = [
        null, undefined, 'ripples', 42,
        { cols: 64, rows: 64 },
        { cols: 64, rows: 64, centers: 1e9, spacing: 1e9, proportion: 1e-9, seam: 1e9 },
        { cols: Number.NaN, rows: Infinity, centers: -5, spacing: -5, proportion: -5, seam: -5 },
        { cols: '12', rows: [8], centers: {}, spacing: 'far', proportion: true, seam: null },
    ];
    const frames = [
        FRAME, { width: 8192, height: 8192 }, { width: 8192, height: 20 }, { width: 8192, height: 1 }, { width: 1, height: 8192 },
        { width: 3, height: 3 }, { width: 0, height: 0 }, { width: Number.NaN, height: 600 },
    ];
    it.each(frames)('never throws and stays within the caps on %j', (frame) => {
        for (const config of hostileConfigs) {
            const { curves, pieceCount } = generateRipples(frame, seeded(1), config);
            expect(curves.length).toBeGreaterThanOrEqual(4);
            expect(curves.length).toBeLessThanOrEqual(6000);
            expect(pieceCount).toBeLessThanOrEqual(MAX_TARGET_PIECES * 1.25);
        }
    });
    it('returns only the borders when no ring fits', () => {
        expect(generateRipples({ width: 3, height: 3 }, seeded(1), { cols: 4, rows: 4 }).curves).toHaveLength(4);
    });
});
