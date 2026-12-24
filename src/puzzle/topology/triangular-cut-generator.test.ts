import { describe, it, expect } from 'vitest';
import {
    triangularCutGenerator,
    catmullRomBezierEdge,
    estimateTriangleFaceCount,
    deriveTriangleColumns,
} from './triangular-cut-generator.js';
import { Curve } from './curve.js';
import { getBaseCutGenerator } from './generator-registry.js';
import { generateTopologyPuzzle } from './generator.js';
import { generateComposablePuzzle } from '../composable-generator.js';

function makeSeededRandom(seed: number): () => number {
    let s = seed | 0;
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function countingRandom() {
    let calls = 0;
    const fn = () => { calls++; return 0.42; };
    return { fn, calls: () => calls };
}

describe('catmullRomBezierEdge', () => {
    const seg = (c: ReturnType<typeof catmullRomBezierEdge>) => c.segments[0];
    const near = (p: { x: number; y: number }, q: { x: number; y: number }) => {
        expect(p.x).toBeCloseTo(q.x, 9);
        expect(p.y).toBeCloseTo(q.y, 9);
    };

    it('reproduces a straight line for collinear, evenly-spaced neighbors', () => {
        const a = { x: 10, y: 0 }, b = { x: 20, y: 0 };
        const got = seg(catmullRomBezierEdge(a, b, { x: 0, y: 0 }, { x: 30, y: 0 }));
        const line = seg(Curve.line(a, b));
        near(got.cp1, line.cp1);
        near(got.cp2, line.cp2);
    });

    it('shares a tangent across a vertex (C1) between adjacent edges', () => {
        const z = { x: 0, y: 0 }, a = { x: 10, y: 5 }, b = { x: 20, y: -5 }, c = { x: 30, y: 0 }, d = { x: 40, y: 4 };
        const e1 = catmullRomBezierEdge(a, b, z, c);
        const e2 = catmullRomBezierEdge(b, c, a, d);
        near(e1.tangentAt(1), e2.tangentAt(0));
    });

    it('falls back to a straight edge when both neighbors are missing', () => {
        const a = { x: 3, y: 7 }, b = { x: 9, y: 2 };
        const got = seg(catmullRomBezierEdge(a, b, undefined, undefined));
        const line = seg(Curve.line(a, b));
        near(got.cp1, line.cp1);
        near(got.cp2, line.cp2);
    });
});

describe('triangularCutGenerator', () => {
    const frame = { width: 800, height: 600 };

    it('has id "triangular"', () => {
        expect(triangularCutGenerator.id).toBe('triangular');
    });

    it('does not advertise borderless support', () => {
        expect(triangularCutGenerator.supportsBorderless).toBeFalsy();
    });

    it('returns the four frame borders first', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(1), { rows: 6, jitter: 0 }).curves;
        expect(curves.length).toBeGreaterThan(4);
        expect(curves[0].start).toEqual({ x: 0, y: 0 });
        expect(curves[0].end).toEqual({ x: 800, y: 0 });
        expect(curves[1].end).toEqual({ x: 800, y: 600 });
        expect(curves[2].end).toEqual({ x: 0, y: 600 });
        expect(curves[3].end).toEqual({ x: 0, y: 0 });
        for (let i = 0; i < 4; i++) expect(curves[i].segments).toHaveLength(1);
    });

    it('draws exactly one outer PRNG value regardless of rows/jitter', () => {
        const a = countingRandom();
        triangularCutGenerator.generate(frame, a.fn, { rows: 4, jitter: 0 });
        expect(a.calls()).toBe(1);

        const b = countingRandom();
        triangularCutGenerator.generate(frame, b.fn, { rows: 12, jitter: 0.4 });
        expect(b.calls()).toBe(1);
    });

    it('is deterministic for a given seed + config', () => {
        const c1 = triangularCutGenerator.generate(frame, makeSeededRandom(7), { rows: 8, jitter: 0.3 }).curves;
        const c2 = triangularCutGenerator.generate(frame, makeSeededRandom(7), { rows: 8, jitter: 0.3 }).curves;
        expect(c1.map(c => c.segments)).toEqual(c2.map(c => c.segments));
    });

    it('keeps all interior cut endpoints within the frame', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(3), { rows: 6, jitter: 0.4 }).curves;
        const eps = 1e-6;
        for (let i = 4; i < curves.length; i++) {
            for (const pt of [curves[i].start, curves[i].end]) {
                expect(pt.x).toBeGreaterThanOrEqual(-eps);
                expect(pt.x).toBeLessThanOrEqual(frame.width + eps);
                expect(pt.y).toBeGreaterThanOrEqual(-eps);
                expect(pt.y).toBeLessThanOrEqual(frame.height + eps);
            }
        }
    });

    it.each([0, 0.4])('emits no duplicate interior edges (jitter %s)', (jitter) => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(5), { rows: 6, jitter }).curves;
        const seen = new Set<string>();
        const r = (n: number) => Math.round(n * 10) / 10;
        for (let i = 4; i < curves.length; i++) {
            const s = curves[i].start, e = curves[i].end;
            const a = `${r(s.x)},${r(s.y)}`;
            const b = `${r(e.x)},${r(e.y)}`;
            const key = a < b ? `${a}|${b}` : `${b}|${a}`;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
        }
    });

    it('bounds total curves for an extreme-aspect frame (curve budget)', () => {
        const curves = triangularCutGenerator.generate(
            { width: 8192, height: 1 },
            makeSeededRandom(1),
            { rows: 64, jitter: 0 },
        ).curves;
        expect(curves.length).toBeGreaterThan(4);
        expect(curves.length).toBeLessThan(8000);
    });

    it('clamps a crafted out-of-range rows override (bgc.rows DoS vector)', () => {
        const curves = triangularCutGenerator.generate(
            frame,
            makeSeededRandom(1),
            { rows: 1_000_000, jitter: 0 },
        ).curves;
        expect(curves.length).toBeGreaterThan(4);
        expect(curves.length).toBeLessThan(8000);
    });

    it('renders real ultrawide panoramas at full density at the max grid (#441)', () => {
        const curveCount = (aspect: number) => triangularCutGenerator.generate(
            { width: Math.round(aspect * 720), height: 720 },
            makeSeededRandom(1),
            { rows: 12, jitter: 0 },
        ).curves.length;

        expect(curveCount(10)).toBeGreaterThan(2500);
        expect(curveCount(20)).toBeGreaterThan(curveCount(16));
        expect(curveCount(50)).toBe(curveCount(25));
        expect(curveCount(50)).toBeLessThan(8000);
    });

    it('the worst case runs the full DCEL pipeline to valid pieces in bounded time', () => {
        const worstCaseCurves = triangularCutGenerator.generate(
            { width: 8192, height: 24 },
            makeSeededRandom(1),
            { rows: 64, jitter: 0 },
        ).curves;
        expect(worstCaseCurves.length).toBeLessThan(8000);

        const start = Date.now();
        const { pieces } = generateTopologyPuzzle(
            16, 64, { width: 8192, height: 24 },
            makeSeededRandom(1),
            { baseCutGeneratorId: 'triangular', tabGeneratorId: 'none', baseCutConfig: { jitter: 0 } },
        );
        const elapsedMs = Date.now() - start;
        expect(pieces.length).toBeGreaterThan(0);
        for (const piece of pieces) {
            expect(piece.edges.length).toBeGreaterThan(0);
        }
        expect(elapsedMs).toBeLessThan(60_000);
    }, 75_000);

    it('jitter changes the interior cuts vs the regular tiling', () => {
        const regular = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0 }).curves;
        const jittered = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0.4 }).curves;
        expect(jittered.map(c => c.segments)).not.toEqual(regular.map(c => c.segments));
    });

    it('is registered in the generator registry', () => {
        expect(getBaseCutGenerator('triangular')).toBe(triangularCutGenerator);
    });

    const chordCross = (s: { p0: { x: number; y: number }; cp1: { x: number; y: number }; cp2: { x: number; y: number }; p3: { x: number; y: number } }, cp: 'cp1' | 'cp2') => {
        const u = { x: s[cp].x - s.p0.x, y: s[cp].y - s.p0.y };
        const v = { x: s.p3.x - s.p0.x, y: s.p3.y - s.p0.y };
        return Math.abs(u.x * v.y - u.y * v.x);
    };
    const allStraight = (curves: Curve[]) =>
        curves.slice(4).every(c => c.segments.length === 1
            && chordCross(c.segments[0], 'cp1') < 1e-6
            && chordCross(c.segments[0], 'cp2') < 1e-6);

    it('leaves interior edges straight when smooth is off', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0.3 }).curves;
        expect(allStraight(curves)).toBe(true);
    });

    it('stays straight with smooth on but jitter 0', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0, smooth: true }).curves;
        expect(allStraight(curves)).toBe(true);
    });

    it('bows at least one interior edge with smooth + jitter', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0.3, smooth: true }).curves;
        const bowed = curves.slice(4).some(c => chordCross(c.segments[0], 'cp1') > 1e-3 || chordCross(c.segments[0], 'cp2') > 1e-3);
        expect(bowed).toBe(true);
    });

    it('shares a tangent between adjacent smoothed edges at a jittered crossing', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0.3, smooth: true }).curves;
        const same = (p: { x: number; y: number }, q: { x: number; y: number }) =>
            Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
        let checked = 0;
        for (let i = 4; i + 1 < curves.length; i++) {
            const c1 = curves[i], c2 = curves[i + 1];
            if (!same(c1.end, c2.start)) continue;
            if (chordCross(c1.segments[0], 'cp2') < 1 || chordCross(c2.segments[0], 'cp1') < 1) continue;
            const t1 = c1.tangentAt(1), t2 = c2.tangentAt(0);
            expect(t1.x).toBeCloseTo(t2.x, 6);
            expect(t1.y).toBeCloseTo(t2.y, 6);
            checked++;
            if (checked >= 3) break;
        }
        expect(checked).toBeGreaterThan(0);
    });

    it('shares a tangent between adjacent smoothed DIAGONAL edges at a jittered crossing', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(9), { rows: 6, jitter: 0.3, smooth: true }).curves;
        const same = (p: { x: number; y: number }, q: { x: number; y: number }) =>
            Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
        const unit = (a: { x: number; y: number }, b: { x: number; y: number }) => {
            const dx = b.x - a.x, dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            return { x: dx / len, y: dy / len };
        };
        let checked = 0;
        for (let i = 4; i < curves.length; i++) {
            const c1 = curves[i];
            const d1 = unit(c1.start, c1.end);
            if (Math.abs(d1.y) < 0.6) continue;
            for (let m = 4; m < curves.length; m++) {
                if (m === i) continue;
                const c2 = curves[m];
                if (!same(c1.end, c2.start)) continue;
                const d2 = unit(c2.start, c2.end);
                if (d1.x * d2.x + d1.y * d2.y < 0.8) continue;
                if (chordCross(c1.segments[0], 'cp2') < 1 || chordCross(c2.segments[0], 'cp1') < 1) continue;
                const t1 = c1.tangentAt(1), t2 = c2.tangentAt(0);
                expect(t1.x).toBeCloseTo(t2.x, 6);
                expect(t1.y).toBeCloseTo(t2.y, 6);
                checked++;
                break;
            }
            if (checked >= 3) break;
        }
        expect(checked).toBeGreaterThan(0);
    });

    it('draws exactly one outer PRNG value with smooth on', () => {
        const c = countingRandom();
        triangularCutGenerator.generate(frame, c.fn, { rows: 12, jitter: 0.4, smooth: true });
        expect(c.calls()).toBe(1);
    });

    it('emits the same interior edge count with smooth on vs off', () => {
        const off = triangularCutGenerator.generate(frame, makeSeededRandom(4), { rows: 8, jitter: 0.3 }).curves;
        const on = triangularCutGenerator.generate(frame, makeSeededRandom(4), { rows: 8, jitter: 0.3, smooth: true }).curves;
        expect(on.length).toBe(off.length);
    });

    it('keeps smoothed curves within the frame', () => {
        const curves = triangularCutGenerator.generate(frame, makeSeededRandom(2), { rows: 6, jitter: 0.4, smooth: true }).curves;
        const eps = 1e-6;
        for (let i = 4; i < curves.length; i++) {
            for (let t = 0; t <= 1; t += 0.02) {
                const p = curves[i].pointAt(t);
                expect(p.x).toBeGreaterThanOrEqual(-eps);
                expect(p.x).toBeLessThanOrEqual(frame.width + eps);
                expect(p.y).toBeGreaterThanOrEqual(-eps);
                expect(p.y).toBeLessThanOrEqual(frame.height + eps);
            }
        }
    });
});

describe('border jitter clamp', () => {
    const preset = { jitter: 0.5, smooth: true };
    const cases = [
        { frame: { width: 1080, height: 608 }, rows: 3 },
        { frame: { width: 1080, height: 720 }, rows: 4 },
        { frame: { width: 1920, height: 640 }, rows: 6 },
    ];

    const colStepOf = (rows: number, frame: { width: number; height: number }) =>
        frame.width / deriveTriangleColumns(rows, frame);

    it('never leaves a lattice vertex in the left/right border danger band', () => {
        let checked = 0;
        for (const { frame, rows } of cases) {
            const colStep = colStepOf(rows, frame);
            for (let seed = 0; seed < 200; seed++) {
                const curves = triangularCutGenerator.generate(
                    frame, makeSeededRandom(seed), { rows, ...preset },
                ).curves;
                for (let i = 4; i < curves.length; i++) {
                    for (const p of [curves[i].pointAt(0), curves[i].pointAt(1)]) {
                        checked++;
                        for (const d of [p.x, frame.width - p.x]) {
                            const inBand = d > 3.001 && d < colStep / 4 - 1e-6;
                            if (inBand) {
                                expect.fail(
                                    `seed ${seed} ${frame.width}x${frame.height} rows ${rows}: ` +
                                    `endpoint (${p.x.toFixed(2)},${p.y.toFixed(2)}) is ${d.toFixed(2)}px ` +
                                    `from a vertical border (band 3..${(colStep / 4).toFixed(1)})`,
                                );
                            }
                        }
                    }
                }
            }
        }
        expect(checked).toBeGreaterThan(0);
    });

    it('keeps production-preset curves within the frame across seeds', () => {
        const eps = 1e-6;
        let checked = 0;
        for (const { frame, rows } of cases) {
            for (let seed = 0; seed < 200; seed++) {
                const curves = triangularCutGenerator.generate(
                    frame, makeSeededRandom(seed), { rows, ...preset },
                ).curves;
                for (let i = 4; i < curves.length; i++) {
                    for (let s = 0; s <= 50; s++) {
                        const p = curves[i].pointAt(s / 50);
                        checked++;
                        if (p.x < -eps || p.x > frame.width + eps
                            || p.y < -eps || p.y > frame.height + eps) {
                            expect.fail(
                                `seed ${seed} ${frame.width}x${frame.height} rows ${rows}: ` +
                                `curve point (${p.x.toFixed(2)},${p.y.toFixed(2)}) outside frame`,
                            );
                        }
                    }
                }
            }
        }
        expect(checked).toBeGreaterThan(0);
    });

    it('regression: seed 1194584204 at 1080×608 has no sliver or bulging piece', () => {
        const frame = { width: 1080, height: 608 };
        const { pieces } = generateComposablePuzzle(6, 3, frame, 1194584204, {
            baseCutGenerator: 'triangular',
            baseCutConfig: { jitter: 0.5, smooth: true },
            tabGenerator: 'none',
        });
        const avgArea = (frame.width * frame.height) / pieces.length;
        for (const [idx, piece] of pieces.entries()) {
            const pts = piece.edges.flatMap(
                (e) => (e.curvePoints?.length ? e.curvePoints : [e.start, e.end]),
            ).map((p) => ({ x: p.x - piece.imageOffset.x, y: p.y - piece.imageOffset.y }));
            for (const p of pts) {
                const at = `piece ${idx} point (${p.x.toFixed(2)},${p.y.toFixed(2)})`;
                expect(p.x, at).toBeGreaterThanOrEqual(-1);
                expect(p.x, at).toBeLessThanOrEqual(frame.width + 1);
                expect(p.y, at).toBeGreaterThanOrEqual(-1);
                expect(p.y, at).toBeLessThanOrEqual(frame.height + 1);
            }
            let area = 0;
            for (let i = 0; i < pts.length; i++) {
                const p = pts[i];
                const q = pts[(i + 1) % pts.length];
                area += p.x * q.y - q.x * p.y;
            }
            expect(Math.abs(area) / 2, `piece ${idx} area`).toBeGreaterThan(avgArea * 0.03);
        }
    });
});

describe('deriveTriangleColumns curve budget', () => {
    it('leaves a 20:1 landscape on the 12-row Composable grid unclamped, the density the budget was sized for', () => {
        expect(deriveTriangleColumns(12, { width: 14400, height: 720 })).toBe(208);
    });

    it('clamps an extreme aspect at the max rows to the column budget so a crafted frame cannot multiply curves', () => {
        expect(deriveTriangleColumns(16, { width: 8192, height: 1 })).toBe(156);
    });
});

describe('triangle row cap', () => {
    const frame = { width: 800, height: 600 };

    it('estimates 16 rows as the cap and clamps larger counts to it because selectTriangleRows re-derives rows from it', () => {
        expect(estimateTriangleFaceCount(16, frame)).toBe(16 * (2 * 18 + 1));
        expect(estimateTriangleFaceCount(64, frame)).toBe(estimateTriangleFaceCount(16, frame));
    });

    it('generates the same lattice for rows 64 as for rows 16 because crafted row counts must be clamped to the cap', () => {
        const capped = triangularCutGenerator.generate(frame, makeSeededRandom(1), { rows: 16, jitter: 0.3 }).curves;
        const crafted = triangularCutGenerator.generate(frame, makeSeededRandom(1), { rows: 64, jitter: 0.3 }).curves;
        expect(crafted.map(c => c.segments)).toEqual(capped.map(c => c.segments));
    });
});

describe('estimateTriangleFaceCount', () => {
    it('computes the strip formula for known cases', () => {
        expect(estimateTriangleFaceCount(2, { width: 400, height: 400 })).toBe(2 * (2 * 2 + 1));
        expect(estimateTriangleFaceCount(3, { width: 1080, height: 720 })).toBe(3 * (2 * 4 + 1));
        expect(estimateTriangleFaceCount(4, { width: 720, height: 1080 })).toBe(4 * (2 * 2 + 1));
    });

    it('matches the exact face count of an unjittered, unsmoothed lattice', () => {
        const cases: Array<[number, { width: number; height: number }]> = [
            [2, { width: 400, height: 400 }],
            [3, { width: 1080, height: 720 }],
            [4, { width: 720, height: 1080 }],
        ];
        for (const [rows, frame] of cases) {
            const { pieces } = generateComposablePuzzle(1, rows, frame, 42, {
                baseCutGenerator: 'triangular',
                baseCutConfig: { jitter: 0, smooth: false },
                tabGenerator: 'none',
            });
            expect(pieces.length).toBe(estimateTriangleFaceCount(rows, frame));
        }
    });

    it('stays close under the production preset (jitter 0.5, smooth)', () => {
        const frame = { width: 1080, height: 720 };
        const estimate = estimateTriangleFaceCount(6, frame);
        const { pieces } = generateComposablePuzzle(1, 6, frame, 7, {
            baseCutGenerator: 'triangular',
            baseCutConfig: { jitter: 0.5, smooth: true },
            tabGenerator: 'none',
        });
        expect(pieces.length).toBeGreaterThan(estimate * 0.85);
        expect(pieces.length).toBeLessThan(estimate * 1.15);
    });
});
