import { describe, it, expect } from 'vitest';
import type { Point } from '../../model/types.js';
import { createSeededRandom as seeded } from '../seeded-random.js';
import { ENDPOINT_ON_CURVE_TOLERANCE, VERTEX_MERGE_TOLERANCE } from './dcel.js';
import { chooseLayout, HAZARD_ALLOWED_PX, layoutHazardPx, layoutPenalty } from './ripples-layout.js';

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

describe('HAZARD_ALLOWED_PX', () => {
    const BORDER_SPLIT_ERROR_PX = 2;
    it('keeps an allowed ring crossing farther from a corner than the border-split error plus the vertex merge tolerance', () => {
        const clearance = ENDPOINT_ON_CURVE_TOLERANCE - HAZARD_ALLOWED_PX;
        expect(clearance).toBeGreaterThanOrEqual(BORDER_SPLIT_ERROR_PX + VERTEX_MERGE_TOLERANCE);
    });
});

describe('layoutHazardPx', () => {
    it('is clear when every ring crossing is far from the frame corners', () => {
        expect(layoutHazardPx([{ x: 600, y: 450 }], 100, FRAME)).toBeLessThanOrEqual(0);
    });
    it('reports a ring that leaves the frame 2 px from a corner', () => {
        const w = Math.hypot(598, 450) / 7;
        expect(layoutHazardPx([{ x: 600, y: 450 }], w, FRAME)).toBeCloseTo(4, 1);
    });
    it('is clear when two centers keep their rings off the ends of the dividing line', () => {
        expect(layoutHazardPx([{ x: 400, y: 450 }, { x: 800, y: 450 }], 90, FRAME)).toBeLessThanOrEqual(0);
    });
    it('reports rings that join on a dividing line 2 px inside the frame', () => {
        const w = Math.hypot(200, 448) / 5;
        expect(layoutHazardPx([{ x: 400, y: 450 }, { x: 800, y: 450 }], w, FRAME)).toBeCloseTo(4, 1);
    });
    it('reports a ring through the point where three regions meet', () => {
        const centers = [{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }];
        const meetingDistance = Math.hypot(200, 250 / 3);
        expect(layoutHazardPx(centers, meetingDistance / 2, { width: 1000, height: 600 })).toBeGreaterThanOrEqual(5.9);
    });
});

describe('chooseLayout', () => {
    it.each([1, 2, 3, 4, 5, 6, 7, 8])('keeps rings clear of region corners at the app image size (seed %i)', (seed) => {
        const frame = { width: 1080, height: 722 };
        const { centers } = chooseLayout({ frame, w: 45, count: 3, spacing: 9 }, seeded(seed));
        expect(centers).toHaveLength(3);
        expect(layoutHazardPx(centers, 45, frame)).toBeLessThanOrEqual(0);
    });

    it('keeps the asked spacing for a layout that is within the allowed hazard', () => {
        const frame = { width: 1080, height: 360 };
        const { centers, sides } = chooseLayout({ frame, w: 80, count: 3, spacing: 9 }, seeded(21));
        expect(sides[0]).toBe(9);
        expect(layoutHazardPx(centers, 80, frame)).toBeLessThanOrEqual(HAZARD_ALLOWED_PX);
    });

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
