import type { Point, Size } from '../../model/types.js';
import { Curve } from './curve.js';

export const TAU = 2 * Math.PI;

export type EdgeKind = 'frame' | 'seam';

export interface CellEdge { a: Point; b: Point; kind: EdgeKind }

/** Convex polygon; each edge's `b` is the next edge's `a`. */
export type Cell = CellEdge[];

/** Radians, a0 in [0, 2π), a1 > a0; a1 may exceed 2π. */
export type Interval = [number, number];

export function wrapAngle(theta: number): number {
    return ((theta % TAU) + TAU) % TAU;
}

export function angleInInterval(theta: number, [a0, a1]: Interval): boolean {
    return wrapAngle(theta - a0) <= a1 - a0;
}

export function pointOnRing(c: Point, r: number, theta: number): Point {
    return { x: c.x + r * Math.cos(theta), y: c.y + r * Math.sin(theta) };
}

export function buildCells(centers: readonly Point[], frame: Size): Cell[] {
    return centers.map((center, i) => {
        let cell = frameCell(frame);
        centers.forEach((other, j) => {
            if (j !== i) cell = clipToNearer(cell, center, other);
        });
        return cell;
    });
}

export function rayToCell(c: Point, theta: number, cell: Cell): { rho: number; kind: EdgeKind } {
    const ux = Math.cos(theta), uy = Math.sin(theta);
    let rho = Infinity;
    let kind: EdgeKind = 'frame';
    for (const edge of cell) {
        const ex = edge.b.x - edge.a.x, ey = edge.b.y - edge.a.y;
        const den = ux * ey - uy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const ax = edge.a.x - c.x, ay = edge.a.y - c.y;
        const along = (ax * ey - ay * ex) / den;
        const onEdge = (ax * uy - ay * ux) / den;
        if (along > 0 && onEdge >= -1e-9 && onEdge <= 1 + 1e-9 && along < rho) {
            rho = along;
            kind = edge.kind;
        }
    }
    return Number.isFinite(rho) ? { rho, kind } : { rho: 0, kind: 'frame' };
}

export function ringIntervals(c: Point, r: number, cell: Cell): 'all' | Interval[] {
    const crossings = ringCrossings(c, r, cell);
    if (crossings.length < 2) return rayToCell(c, 0, cell).rho > r ? 'all' : [];
    crossings.sort((p, q) => p - q);
    const intervals: Interval[] = [];
    crossings.forEach((a0, i) => {
        const a1 = i + 1 < crossings.length ? crossings[i + 1] : crossings[0] + TAU;
        if (a1 - a0 > 1e-6 && rayToCell(c, (a0 + a1) / 2, cell).rho > r) intervals.push([a0, a1]);
    });
    return intervals;
}

const MAX_ARC_SEGMENT = Math.PI / 4;

export function arcCurve(c: Point, r: number, a0: number, a1: number): Curve {
    const count = Math.max(1, Math.ceil((a1 - a0) / MAX_ARC_SEGMENT - 1e-9));
    const delta = (a1 - a0) / count;
    const handle = (4 / 3) * Math.tan(delta / 4) * r;
    const points: Point[] = [pointOnRing(c, r, a0)];
    for (let i = 0; i < count; i++) {
        const t0 = a0 + i * delta;
        const t1 = i + 1 === count ? a1 : t0 + delta;
        const p0 = pointOnRing(c, r, t0);
        const p3 = pointOnRing(c, r, t1);
        points.push(
            { x: p0.x - handle * Math.sin(t0), y: p0.y + handle * Math.cos(t0) },
            { x: p3.x + handle * Math.sin(t1), y: p3.y - handle * Math.cos(t1) },
            p3,
        );
    }
    return Curve.fromBezierPath(points);
}

function frameCell(frame: Size): Cell {
    const corners: Point[] = [
        { x: 0, y: 0 },
        { x: frame.width, y: 0 },
        { x: frame.width, y: frame.height },
        { x: 0, y: frame.height },
    ];
    return corners.map((a, i) => ({ a, b: corners[(i + 1) % corners.length], kind: 'frame' }));
}

function clipToNearer(cell: Cell, center: Point, other: Point): Cell {
    const nx = other.x - center.x, ny = other.y - center.y;
    const limit = (other.x * other.x + other.y * other.y - center.x * center.x - center.y * center.y) / 2;
    const side = (p: Point) => nx * p.x + ny * p.y - limit;

    const vertices: Array<{ p: Point; kind: EdgeKind }> = [];
    for (const edge of cell) {
        const sa = side(edge.a), sb = side(edge.b);
        const crossing = (): Point => {
            const t = sa / (sa - sb);
            return { x: edge.a.x + (edge.b.x - edge.a.x) * t, y: edge.a.y + (edge.b.y - edge.a.y) * t };
        };
        if (sa <= 0) {
            vertices.push({ p: edge.a, kind: edge.kind });
            if (sb > 0) vertices.push({ p: crossing(), kind: 'seam' });
        } else if (sb <= 0) {
            vertices.push({ p: crossing(), kind: edge.kind });
        }
    }
    if (vertices.length < 3) return [];
    return vertices.map((v, i) => ({ a: v.p, b: vertices[(i + 1) % vertices.length].p, kind: v.kind }));
}

function ringCrossings(c: Point, r: number, cell: Cell): number[] {
    const angles: number[] = [];
    for (const { a, b } of cell) {
        const ex = b.x - a.x, ey = b.y - a.y;
        const fx = a.x - c.x, fy = a.y - c.y;
        const qa = ex * ex + ey * ey;
        const qb = 2 * (fx * ex + fy * ey);
        const disc = qb * qb - 4 * qa * (fx * fx + fy * fy - r * r);
        if (disc <= 0) continue;
        for (const sign of [-1, 1]) {
            const t = (-qb + sign * Math.sqrt(disc)) / (2 * qa);
            if (t >= 0 && t <= 1) angles.push(wrapAngle(Math.atan2(fy + ey * t, fx + ex * t)));
        }
    }
    return angles;
}
