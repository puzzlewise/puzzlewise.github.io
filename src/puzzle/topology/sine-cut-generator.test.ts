import { describe, it, expect } from 'vitest';
import { sineCutGenerator } from './sine-cut-generator.js';

describe('sineCutGenerator', () => {
    it('has id "sine"', () => {
        expect(sineCutGenerator.id).toBe('sine');
    });

    it('produces 4 border curves followed by internal cuts', () => {
        const random = makeSeededRandom(42);
        const curves = sineCutGenerator.generate(
            { width: 600, height: 400 },
            random,
            {
                cols: 3, rows: 2,
                ha: 0.1, hf: 1,
                va: 0.1, vf: 1,
            },
        ).curves;
        expect(curves).toHaveLength(7);
        expect(curves[0].segments).toHaveLength(1);
        expect(curves[1].segments).toHaveLength(1);
        expect(curves[2].segments).toHaveLength(1);
        expect(curves[3].segments).toHaveLength(1);
        expect(curves[4].segments.length).toBeGreaterThanOrEqual(4);
    });

    it('emits straight lines when amplitude or frequency is zero', () => {
        const random = makeSeededRandom(1);
        const curves = sineCutGenerator.generate(
            { width: 100, height: 100 },
            random,
            {
                cols: 2, rows: 2,
                ha: 0, hf: 1,
                va: 1, vf: 0,
            },
        ).curves;
        expect(curves[4].segments).toHaveLength(1);
        expect(curves[5].segments).toHaveLength(1);
    });
});

describe('sineCutGenerator amplitude units', () => {
    const frame = { width: 800, height: 300 };
    const config = { cols: 2, rows: 3, ha: 0.4, hf: 1, va: 0.2, vf: 1 };
    const curves = sineCutGenerator.generate(frame, () => 0.25, config).curves;
    const peakDeviation = (index: number, axis: 'x' | 'y', base: number) => {
        const curve = curves[index];
        let peak = 0;
        for (let i = 0; i <= 400; i++) peak = Math.max(peak, Math.abs(curve.pointAt(i / 400)[axis] - base));
        return peak;
    };

    it('scales ha by the piece height because ha is a fraction of piece height', () => {
        expect(peakDeviation(4, 'y', 100)).toBeCloseTo(0.4 * (300 / 3) / 2, 0);
    });
    it('scales va by the piece width because va is a fraction of piece width', () => {
        expect(peakDeviation(6, 'x', 400)).toBeCloseTo(0.2 * (800 / 2) / 2, 0);
    });
});

describe('sineCutGenerator capability', () => {
    it('advertises borderless support', () => {
        expect(sineCutGenerator.supportsBorderless).toBe(true);
    });
});

describe('sineCutGenerator borderless oversize', () => {
    const frame = { width: 800, height: 600 };
    function countingRandom() {
        let calls = 0;
        const fn = () => { calls++; return 0.5; };
        return { fn, calls: () => calls };
    }

    it('bordered: 2x2 grid → 4 border + 1 + 1 = 6 curves', () => {
        const r = countingRandom();
        const curves = sineCutGenerator.generate(frame, r.fn, { cols: 2, rows: 2, ha: 0, hf: 0, va: 0, vf: 0 }).curves;
        expect(curves.length).toBe(6);
    });

    it('borderless: 2x2 grid oversizes to 4x4 → 4 border + 3 + 3 = 10 curves', () => {
        const r = countingRandom();
        const curves = sineCutGenerator.generate(frame, r.fn, { cols: 2, rows: 2, ha: 0, hf: 0, va: 0, vf: 0, borderless: true }).curves;
        expect(curves.length).toBe(10);
    });

    it('borderless draws the oversized number of per-cut phase offsets', () => {
        const bordered = countingRandom();
        sineCutGenerator.generate(frame, bordered.fn, { cols: 2, rows: 2, ha: 0.2, hf: 1, va: 0.2, vf: 1 });
        const borderless = countingRandom();
        sineCutGenerator.generate(frame, borderless.fn, { cols: 2, rows: 2, ha: 0.2, hf: 1, va: 0.2, vf: 1, borderless: true });
        expect(bordered.calls()).toBe(6);
        expect(borderless.calls()).toBe(10);
    });

    it('bordered draw count is unchanged when borderless is absent (PRNG contract)', () => {
        const r = countingRandom();
        sineCutGenerator.generate(frame, r.fn, { cols: 3, rows: 2, ha: 0.2, hf: 1, va: 0.2, vf: 1 });
        expect(r.calls()).toBe(7);
    });
});

describe('sineCutGenerator expected piece count', () => {
    const expectedFor = (config: unknown) =>
        sineCutGenerator.generate({ width: 100, height: 100 }, () => 0.5, config).expectedPieceCount;

    it('is cols x rows for a bordered grid', () => {
        expect(expectedFor({ cols: 16, rows: 12 })).toBe(192);
    });

    it('oversizes by one piece on each side when borderless', () => {
        expect(expectedFor({ cols: 16, rows: 12, borderless: true })).toBe(18 * 14);
    });

    it('is one piece for a config with no dims', () => {
        expect(expectedFor({})).toBe(1);
        expect(expectedFor(undefined)).toBe(1);
        expect(sineCutGenerator.generate({ width: 100, height: 100 }, () => 0.5, {}).curves).toHaveLength(4);
    });
});

function makeSeededRandom(seed: number): () => number {
    let s = seed | 0;
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
