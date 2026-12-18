import { describe, it, expect } from 'vitest';
import {
    arcCurve,
    buildCells,
    pointOnRing,
    rayToCell,
    ringIntervals,
    type Cell,
    type Interval,
} from './ripples-geometry.js';

const FRAME = { width: 1000, height: 600 };
const A = { x: 300, y: 300 };
const B = { x: 700, y: 300 };

function polygonArea(cell: Cell): number {
    let twice = 0;
    for (const { a, b } of cell) twice += a.x * b.y - b.x * a.y;
    return Math.abs(twice) / 2;
}

describe('buildCells', () => {
    it('gives a lone center the whole frame', () => {
        const [cell] = buildCells([A], FRAME);
        expect(cell).toHaveLength(4);
        expect(cell.every(e => e.kind === 'frame')).toBe(true);
        expect(polygonArea(cell)).toBeCloseTo(600_000, 3);
    });
    it('splits two centers along the line midway between them', () => {
        const [left, right] = buildCells([A, B], FRAME);
        const seams = left.filter(e => e.kind === 'seam');
        expect(seams).toHaveLength(1);
        expect(seams[0].a.x).toBeCloseTo(500, 6);
        expect(seams[0].b.x).toBeCloseTo(500, 6);
        expect(polygonArea(left)).toBeCloseTo(300_000, 3);
        expect(polygonArea(right)).toBeCloseTo(300_000, 3);
    });
    it('makes three cells meet at the point equidistant from all three', () => {
        const cells = buildCells([{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }], FRAME);
        for (const cell of cells) {
            expect(cell.filter(e => e.kind === 'seam')).toHaveLength(2);
            expect(cell.some(e => Math.hypot(e.a.x - 500, e.a.y - 850 / 3) < 1e-6)).toBe(true);
        }
    });
});

describe('rayToCell', () => {
    const [left] = buildCells([A, B], FRAME);
    it('reports the dividing line', () => {
        expect(rayToCell(A, 0, left)).toEqual({ rho: expect.closeTo(200, 6), kind: 'seam' });
    });
    it('reports the frame', () => {
        expect(rayToCell(A, Math.PI, left)).toEqual({ rho: expect.closeTo(300, 6), kind: 'frame' });
        expect(rayToCell(A, Math.PI / 2, left)).toEqual({ rho: expect.closeTo(300, 6), kind: 'frame' });
    });
});

describe('ringIntervals', () => {
    const [left] = buildCells([A, B], FRAME);
    it('is "all" for a ring that stays inside', () => {
        expect(ringIntervals(A, 100, left)).toBe('all');
    });
    it('cuts one gap where the ring crosses the dividing line', () => {
        const iv = ringIntervals(A, 250, left) as Interval[];
        expect(iv).toHaveLength(1);
        expect(iv[0][0]).toBeCloseTo(0.6435, 3);
        expect(iv[0][1]).toBeCloseTo(5.6397, 3);
    });
    it('keeps four arcs when the ring leaves through all four sides', () => {
        const iv = ringIntervals(A, 320, left) as Interval[];
        const expected = [[0.8957, 1.2154], [1.9262, 2.7862], [3.4970, 4.3570], [5.0678, 5.3875]];
        expect(iv).toHaveLength(4);
        iv.forEach(([a0, a1], i) => {
            expect(a0).toBeCloseTo(expected[i][0], 3);
            expect(a1).toBeCloseTo(expected[i][1], 3);
        });
    });
    it('is empty for a ring wholly outside', () => {
        expect(ringIntervals(A, 1000, left)).toEqual([]);
    });
});

describe('arcCurve', () => {
    it('follows the circle and ends where asked', () => {
        const c = { x: 0, y: 0 };
        const arc = arcCurve(c, 500, 0.3, 3.3);
        expect(arc.segments).toHaveLength(4);
        expect(arc.start.x).toBeCloseTo(pointOnRing(c, 500, 0.3).x, 9);
        expect(arc.end.y).toBeCloseTo(pointOnRing(c, 500, 3.3).y, 9);
        for (let t = 0; t <= 1; t += 0.05) {
            const p = arc.pointAt(t);
            expect(Math.abs(Math.hypot(p.x, p.y) - 500)).toBeLessThan(0.05);
        }
    });
});
