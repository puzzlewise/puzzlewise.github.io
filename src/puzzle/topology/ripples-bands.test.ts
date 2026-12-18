import { describe, it, expect } from 'vitest';
import type { Point } from '../../model/types.js';
import { createSeededRandom as seeded } from '../seeded-random.js';
import { buildRings, countPieces, placeCuts, planRipples, type RadialCut } from './ripples-bands.js';
import { pointOnRing, type Interval } from './ripples-geometry.js';

const FRAME = { width: 1200, height: 900 };

function cutPoint(centers: readonly Point[], cut: RadialCut, t: number, w: number): Point {
    return pointOnRing(centers[cut.center], cut.k * w + t * (cut.endRadius - cut.k * w), cut.theta);
}

function nearestCenter(centers: readonly Point[], p: Point): number {
    const distances = centers.map(c => Math.hypot(c.x - p.x, c.y - p.y));
    return distances.indexOf(Math.min(...distances));
}

describe('buildRings', () => {
    it('emits full circles, clipped arcs, and no small corner caps', () => {
        const w = 88;
        const { arcs, omitted } = buildRings([{ x: 600, y: 450 }], FRAME, w, w * 165, 160);
        const of = (k: number) => arcs.filter(a => a.k === k);
        for (let k = 1; k <= 5; k++) expect(of(k).map(a => a.interval)).toEqual(['all']);
        expect(of(6)).toHaveLength(2);
        expect(of(7)).toHaveLength(4);
        expect(arcs.some(a => a.k >= 8)).toBe(false);
        expect(omitted.filter(o => o.k === 8)).toHaveLength(4);
    });

    it('joins equal-numbered rings of two centers into chains', () => {
        const w = 80;
        const centers = [{ x: 300, y: 450 }, { x: 300 + 9 * w, y: 450 }];
        const { arcs } = buildRings(centers, FRAME, w, w * 150, 160);
        const ring5 = arcs.filter(a => a.k === 5);
        expect(ring5).toHaveLength(4);
        const chains = new Map<number, number[]>();
        for (const a of ring5) chains.set(a.chain, [...(chains.get(a.chain) ?? []), a.center]);
        expect(chains.size).toBe(2);
        for (const members of chains.values()) expect(members.sort((p, q) => p - q)).toEqual([0, 1]);
        const ring4 = arcs.filter(a => a.k === 4);
        expect(new Set(ring4.map(a => a.chain)).size).toBe(ring4.length);
    });

    it('drops the arcs around a three-region meeting point just outside a ring', () => {
        const frame = { width: 1000, height: 600 };
        const centers = [{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }];
        const w = Math.hypot(200, 250 / 3) / 2.05;
        const { arcs, omitted } = buildRings(centers, frame, w, w * w * 1.875, 160);
        expect(omitted.filter(o => o.k === 2)).toHaveLength(3);
        const meeting = { x: 500, y: 850 / 3 };
        for (const a of arcs.filter(x => x.k === 2 && x.interval !== 'all')) {
            const [a0, a1] = a.interval as Interval;
            for (const th of [a0, a1]) {
                const p = pointOnRing(centers[a.center], 2 * w, th);
                expect(Math.hypot(p.x - meeting.x, p.y - meeting.y)).toBeGreaterThan(20);
            }
        }
    });

    it('stops at maxRings', () => {
        const { arcs } = buildRings([{ x: 600, y: 450 }], FRAME, 10, 10 * 18.75, 12);
        expect(Math.max(...arcs.map(a => a.k))).toBe(12);
    });
});

describe('placeCuts', () => {
    const two = [{ x: 300, y: 450 }, { x: 1020, y: 450 }];
    const params = { w: 80, s: 150, seam: 1 };
    const build = (centers: Point[], seed: number, p = params) => {
        const rings = buildRings(centers, FRAME, p.w, p.w * p.s, 160);
        return { rings, cuts: placeCuts(centers, rings, p, seeded(seed)) };
    };

    it.each([1, 2, 3, 4, 5])('keeps every cut inside its own region and the frame (seed %i)', (seed) => {
        const { cuts } = build(two, seed);
        expect(cuts.length).toBeGreaterThan(40);
        for (const cut of cuts) {
            for (const t of [0.02, 0.25, 0.5, 0.75, 0.98]) {
                const p = cutPoint(two, cut, t, 80);
                expect(nearestCenter(two, p)).toBe(cut.center);
                expect(p.x).toBeGreaterThanOrEqual(-1e-6);
                expect(p.x).toBeLessThanOrEqual(FRAME.width + 1e-6);
                expect(p.y).toBeGreaterThanOrEqual(-1e-6);
                expect(p.y).toBeLessThanOrEqual(FRAME.height + 1e-6);
            }
        }
    });

    it.each([1, 2, 3])('ends every cut on the next ring or on the frame (seed %i)', (seed) => {
        const { cuts } = build(two, seed);
        expect(cuts.every(c => c.k >= 1)).toBe(true);
        for (const cut of cuts) {
            if (cut.endsOnFrame) {
                const p = cutPoint(two, cut, 1, 80);
                const toBorder = Math.min(p.x, p.y, FRAME.width - p.x, FRAME.height - p.y);
                expect(Math.abs(toBorder)).toBeLessThan(1e-6);
                expect(cut.endRadius).toBeGreaterThanOrEqual((cut.k + 0.35) * 80 - 1e-6);
            } else {
                expect(cut.endRadius).toBeCloseTo((cut.k + 1) * 80, 9);
            }
        }
    });

    it.each([1, 2, 3])('keeps cut ends on a shared ring a quarter piece length apart (seed %i)', (seed) => {
        const { cuts } = build(two, seed);
        for (const center of [0, 1]) {
            for (let k = 2; k <= 12; k++) {
                const angles = cuts
                    .filter(c => c.center === center && ((c.k === k) || (c.k === k - 1 && !c.endsOnFrame)))
                    .map(c => c.theta);
                for (let i = 0; i < angles.length; i++) for (let j = i + 1; j < angles.length; j++) {
                    const gap = Math.abs(Math.atan2(Math.sin(angles[i] - angles[j]), Math.cos(angles[i] - angles[j])));
                    expect(gap * k * 80).toBeGreaterThanOrEqual(0.25 * 150 * 0.99);
                }
            }
        }
    });

    it('divides full rings into pieces of about one normal area', () => {
        const p = { w: 88, s: 165, seam: 1 };
        const { cuts } = build([{ x: 600, y: 450 }], 1, p);
        const perBand = (k: number) => cuts.filter(c => c.k === k).length;
        expect(Math.abs(perBand(1) - 5)).toBeLessThanOrEqual(1);
        expect(Math.abs(perBand(2) - 8)).toBeLessThanOrEqual(1);
        expect(Math.abs(perBand(3) - 12)).toBeLessThanOrEqual(1);
    });
});

describe('countPieces', () => {
    const w = 190;
    const rings = buildRings([{ x: 600, y: 450 }], FRAME, w, w * 356, 160);
    const cut = (k: number, theta: number): RadialCut =>
        ({ center: 0, k, theta, endRadius: (k + 1) * w, endsOnFrame: false });

    it('counts the disc, the bands and the two side regions when nothing is cut', () => {
        expect(rings.arcs.map(a => a.k).sort((p, q) => p - q)).toEqual([1, 2, 3, 3]);
        expect(countPieces(rings, [])).toBe(5);
    });
    it('adds nothing for the first cut between two loose circles, one for the next', () => {
        expect(countPieces(rings, [cut(1, 0.1)])).toBe(5);
        expect(countPieces(rings, [cut(1, 0.1), cut(1, 3)])).toBe(6);
    });
    it('treats arcs that end on the frame as connected to it', () => {
        const band1 = [cut(1, 0.1), cut(1, 3)];
        expect(countPieces(rings, [...band1, cut(2, 0.2)])).toBe(6);
        expect(countPieces(rings, [...band1, cut(2, 0.2), cut(2, 3.3)])).toBe(7);
    });
    it('counts a cut that ends on the frame', () => {
        const toFrame: RadialCut = { center: 0, k: 3, theta: 0, endRadius: 600, endsOnFrame: true };
        expect(countPieces(rings, [toFrame])).toBe(6);
    });
});

describe('planRipples', () => {
    it('returns rings, cuts and a count for two centers', () => {
        const centers = [{ x: 300, y: 450 }, { x: 1020, y: 450 }];
        const plan = planRipples(centers, FRAME, { w: 80, s: 150, seam: 1 }, seeded(1), 160);
        expect(plan.cuts.length).toBeGreaterThan(40);
        expect(plan.pieceCount).toBeGreaterThan(70);
        expect(plan.pieceCount).toBeLessThan(110);
    });
});
