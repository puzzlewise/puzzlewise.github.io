import { describe, it, expect } from 'vitest';
import { buildRings } from './ripples-bands.js';
import { pointOnRing, type Interval } from './ripples-geometry.js';

const FRAME = { width: 1200, height: 900 };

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
        for (const members of chains.values()) expect(members.sort()).toEqual([0, 1]);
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
