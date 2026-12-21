import { describe, it, expect, vi, afterEach } from 'vitest';
import { tracedTabGenerator } from './traced-tab-generator.js';
import { Curve } from './curve.js';
import { createSeededRandom } from '../seeded-random.js';
import { scaleBezierPath } from '../composable/bezier-path.js';
import {
    computeTabPlacement,
    spliceSmoothedFromPath,
    DEFAULT_TAB_PLACEMENT,
} from './tab-generator-helpers.js';

describe('tracedTabGenerator', () => {
    it('has id "traced"', () => {
        expect(tracedTabGenerator.id).toBe('traced');
    });

    it('produces a curve with the same start and end as the input edge', () => {
        const random = createSeededRandom(42);
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const result = tracedTabGenerator.generate(edge, random, {});
        expect(result).not.toBeNull();
        expect(result!.start.x).toBeCloseTo(edge.start.x);
        expect(result!.start.y).toBeCloseTo(edge.start.y);
        expect(result!.end.x).toBeCloseTo(edge.end.x);
        expect(result!.end.y).toBeCloseTo(edge.end.y);
    });

    it('returns null for edges that are too short', () => {
        const random = createSeededRandom(1);
        const shortEdge = Curve.line({ x: 0, y: 0 }, { x: 10, y: 0 });
        expect(tracedTabGenerator.generate(shortEdge, random, {})).toBeNull();
    });

    it('consumes 3 outer PRNG calls per successful tab (2 placement + 1 template subSeed)', () => {
        let calls = 0;
        const counting = (): number => {
            calls++;
            return 0.5;
        };
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const result = tracedTabGenerator.generate(edge, counting, {});
        expect(result).not.toBeNull();
        expect(calls).toBe(3);
    });
});

describe('tracedTabGenerator.generateVariants', () => {
    it('first variant equals generate() for the same seed', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const viaGenerate = tracedTabGenerator.generate(edge, createSeededRandom(7), {});
        const iter = tracedTabGenerator.generateVariants!(edge, createSeededRandom(7), {})[Symbol.iterator]();
        const first = iter.next().value as ReturnType<typeof tracedTabGenerator.generate>;
        expect(first).not.toBeNull();
        expect(viaGenerate).not.toBeNull();
        expect(first!.segments).toEqual(viaGenerate!.segments);
    });

    it('consumes exactly 3 outer PRNG calls regardless of variants pulled', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        let calls = 0;
        const counting = () => { calls++; return 0.5; };
        const all = [...tracedTabGenerator.generateVariants!(edge, counting, {})];
        expect(all.length).toBeGreaterThan(1);
        expect(calls).toBe(3);
    });

    it('yields nothing for a too-short edge (no PRNG drawn)', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 10, y: 0 });
        let calls = 0;
        const counting = () => { calls++; return 0.5; };
        const all = [...tracedTabGenerator.generateVariants!(edge, counting, {})];
        expect(all).toHaveLength(0);
        expect(calls).toBe(0);
    });

    it('every yielded variant keeps the edge endpoints', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        for (const v of tracedTabGenerator.generateVariants!(edge, createSeededRandom(3), {})) {
            if (!v) continue;
            expect(v.start.x).toBeCloseTo(0);
            expect(v.end.x).toBeCloseTo(240);
        }
    });

    it('default ladder (no deepResolve) yields exactly the 4 original rungs', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const all = [...tracedTabGenerator.generateVariants!(edge, createSeededRandom(7), {})];
        expect(all).toHaveLength(4);
    });

    it('deepResolve yields the 10-rung deep ladder', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const all = [
            ...tracedTabGenerator.generateVariants!(edge, createSeededRandom(7), {
                deepResolve: true,
            }),
        ];
        expect(all).toHaveLength(10);
    });

    it('deep ladder shares its first three rungs with the default ladder', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const def = [...tracedTabGenerator.generateVariants!(edge, createSeededRandom(7), {})];
        const deep = [
            ...tracedTabGenerator.generateVariants!(edge, createSeededRandom(7), {
                deepResolve: true,
            }),
        ];
        for (let i = 0; i < 3; i++) {
            expect(deep[i]).not.toBeNull();
            expect(def[i]).not.toBeNull();
            expect(deep[i]!.segments).toEqual(def[i]!.segments);
        }
        expect(deep[3]!.segments).not.toEqual(def[3]!.segments);
    });

    it('deep ladder still consumes exactly 3 outer PRNG calls', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        let calls = 0;
        const counting = () => { calls++; return 0.5; };
        const all = [
            ...tracedTabGenerator.generateVariants!(edge, counting, { deepResolve: true }),
        ];
        expect(all).toHaveLength(10);
        expect(calls).toBe(3);
    });

    it('every deep-ladder variant keeps the edge endpoints', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        for (const v of tracedTabGenerator.generateVariants!(edge, createSeededRandom(3), {
            deepResolve: true,
        })) {
            if (!v) continue;
            expect(v.start.x).toBeCloseTo(0);
            expect(v.end.x).toBeCloseTo(240);
        }
    });
});

describe('tracedTabGenerator trace-set version', () => {
    it('version 1 reproduces the same tab as an un-versioned config', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const a = tracedTabGenerator.generate(edge, createSeededRandom(55), {});
        const b = tracedTabGenerator.generate(edge, createSeededRandom(55), { traceSetVersion: 1 });
        expect(a).not.toBeNull();
        expect(b!.segments).toEqual(a!.segments);
    });

    it('an unknown version falls back to v1 output', () => {
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const v1 = tracedTabGenerator.generate(edge, createSeededRandom(77), { traceSetVersion: 1 });
        const future = tracedTabGenerator.generate(edge, createSeededRandom(77), { traceSetVersion: 999 });
        expect(future!.segments).toEqual(v1!.segments);
    });

    it('still consumes exactly 3 outer PRNG calls with a version set', () => {
        let calls = 0;
        const counting = (): number => { calls++; return 0.5; };
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        tracedTabGenerator.generate(edge, counting, { traceSetVersion: 1 });
        expect(calls).toBe(3);
    });
});

describe('tracedTabGenerator.generateVariants null slots', () => {
    afterEach(() => {
        vi.doUnmock('../composable/tab-shapes-traced.js');
        vi.resetModules();
    });

    async function loadWithTemplateWiderThanTheMargins() {
        vi.resetModules();
        vi.doMock('../composable/tab-shapes-traced.js', async importOriginal => ({
            ...(await importOriginal<typeof import('../composable/tab-shapes-traced.js')>()),
            createTracedTabTemplate: () => ({
                name: 'too-wide-at-full-size',
                generate: () => [
                    { x: 0.05, y: 0 }, { x: 0.2, y: 0.4 }, { x: 0.8, y: 0.4 }, { x: 0.95, y: 0 },
                ],
            }),
        }));
        return (await import('./traced-tab-generator.js')).tracedTabGenerator;
    }

    it('yields a null for each rung whose tab does not fit so the rung index stays the slot position', async () => {
        const generator = await loadWithTemplateWiderThanTheMargins();
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const slots = [...generator.generateVariants!(edge, createSeededRandom(7), {})];
        expect(slots.map(slot => slot === null)).toEqual([true, true, false, false]);
    });
});

describe('tracedTabGenerator deep ladder order', () => {
    const fittingPath = [
        { x: 0.35, y: 0 }, { x: 0.37, y: 0.1 }, { x: 0.4, y: 0.2 },
        { x: 0.5, y: 0.25 },
        { x: 0.6, y: 0.2 }, { x: 0.63, y: 0.1 }, { x: 0.65, y: 0 },
    ];

    afterEach(() => {
        vi.doUnmock('../composable/tab-shapes-traced.js');
        vi.resetModules();
    });

    it('tries each scale upright then inverted, largest first, then the center-pulled tier, because the first surviving rung is committed', async () => {
        vi.resetModules();
        vi.doMock('../composable/tab-shapes-traced.js', async importOriginal => ({
            ...(await importOriginal<typeof import('../composable/tab-shapes-traced.js')>()),
            createTracedTabTemplate: () => ({
                name: 'fits-at-every-scale',
                generate: () => fittingPath,
            }),
        }));
        const { tracedTabGenerator: mockedTemplateGenerator } = await import('./traced-tab-generator.js');
        const edge = Curve.line({ x: 0, y: 0 }, { x: 240, y: 0 });
        const placement = computeTabPlacement(edge, DEFAULT_TAB_PLACEMENT, createSeededRandom(7))!;
        const { tCenter, isTab } = placement;
        const tPulled = tCenter + (0.5 - tCenter) * 0.5;
        const shrink = 0.8;
        const scales = [1, shrink, shrink * shrink, shrink * shrink * shrink];
        const rungs: Array<[number, boolean, number]> = [];
        for (const scale of scales) {
            rungs.push([tCenter, isTab, scale], [tCenter, !isTab, scale]);
        }
        rungs.push([tPulled, isTab, scales[3]], [tPulled, !isTab, scales[3]]);

        const actual = [
            ...mockedTemplateGenerator.generateVariants!(edge, createSeededRandom(7), { deepResolve: true }),
        ];

        expect(actual).toHaveLength(10);
        rungs.forEach(([tc, tab, scale], i) => {
            const expected = spliceSmoothedFromPath(
                edge, tc, tab, scaleBezierPath(fittingPath, scale, scale),
            );
            expect(expected).not.toBeNull();
            expect(actual[i]!.segments).toEqual(expected!.segments);
        });
    });
});
