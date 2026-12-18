import { describe, it, expect } from 'vitest';
import type { Point } from '../../model/types.js';
import { createSeededRandom as seeded } from '../seeded-random.js';
import { chooseLayout, layoutPenalty } from './ripples-layout.js';

const FRAME = { width: 1200, height: 900 };

describe('layoutPenalty', () => {
    it('passes a center whose rings stay clear of the borders', () => {
        expect(layoutPenalty([{ x: 430, y: 450 }], 100, FRAME)).toBeCloseTo(-0.05, 6);
    });
    it('fails a center with a ring just short of a border', () => {
        expect(layoutPenalty([{ x: 405, y: 450 }], 100, FRAME)).toBeCloseTo(0.2, 6);
    });
    it('ignores a border nearer than one band width', () => {
        expect(layoutPenalty([{ x: 50, y: 450 }], 100, FRAME)).toBeCloseTo(-0.25, 6);
    });
    it('fails three centers whose meeting point sits on a ring', () => {
        const centers = [{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }];
        const meetingDistance = Math.hypot(200, 250 / 3);
        expect(layoutPenalty(centers, meetingDistance / 2, { width: 1000, height: 600 }))
            .toBeGreaterThanOrEqual(0.19);
    });
});

describe('chooseLayout', () => {
    const inset = (p: Point, w: number) =>
        p.x >= 0.5 * w && p.x <= FRAME.width - 0.5 * w && p.y >= 0.5 * w && p.y <= FRAME.height - 0.5 * w;

    it.each([1, 2, 3, 4, 5, 6, 7, 8])('places one center that passes the rules (seed %i)', (seed) => {
        const { centers, sides } = chooseLayout({ frame: FRAME, w: 80, count: 1, spacing: 9 }, seeded(seed));
        expect(centers).toHaveLength(1);
        expect(sides).toEqual([]);
        expect(inset(centers[0], 80)).toBe(true);
        expect(layoutPenalty(centers, 80, FRAME)).toBeLessThanOrEqual(0);
    });
    it('puts two centers exactly the asked spacing apart', () => {
        const { centers, sides } = chooseLayout({ frame: FRAME, w: 80, count: 2, spacing: 9 }, seeded(3));
        expect(sides).toEqual([9]);
        expect(Math.hypot(centers[0].x - centers[1].x, centers[0].y - centers[1].y)).toBeCloseTo(720, 6);
        expect(centers.every(c => inset(c, 80))).toBe(true);
    });
    it.each([1, 2, 3, 4])('gives three centers odd spacings and no angle over 120° (seed %i)', (seed) => {
        const { centers, sides } = chooseLayout({ frame: FRAME, w: 64, count: 3, spacing: 9 }, seeded(seed));
        expect(centers).toHaveLength(3);
        expect(sides[0]).toBe(9);
        const [a, b, c] = sides;
        expect(b + c).toBeGreaterThan(a);
        expect(b * b + c * c - a * a).toBeGreaterThanOrEqual(-b * c);
        const measured = [[0, 1], [0, 2], [1, 2]]
            .map(([i, j]) => Math.hypot(centers[i].x - centers[j].x, centers[i].y - centers[j].y) / 64)
            .sort((p, q) => q - p);
        measured.forEach((m, i) => expect(m).toBeCloseTo(sides[i], 6));
        for (const m of sides) expect(m % 2).toBe(1);
    });
    it('falls back when the frame cannot hold the request', () => {
        const small = { width: 400, height: 300 };
        const { centers, sides } = chooseLayout({ frame: small, w: 100, count: 3, spacing: 15 }, seeded(1));
        expect(centers.length).toBeGreaterThanOrEqual(1);
        expect(centers.length).toBeLessThan(3);
        for (const m of sides) expect(m % 2).toBe(1);
        for (const c of centers) {
            expect(c.x).toBeGreaterThanOrEqual(50);
            expect(c.x).toBeLessThanOrEqual(350);
            expect(c.y).toBeGreaterThanOrEqual(50);
            expect(c.y).toBeLessThanOrEqual(250);
        }
    });
    it('is deterministic for a seed', () => {
        const req = { frame: FRAME, w: 80, count: 3, spacing: 11 };
        expect(chooseLayout(req, seeded(7))).toEqual(chooseLayout(req, seeded(7)));
    });
});
