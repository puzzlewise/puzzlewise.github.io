import type { Point, Size } from '../../model/types.js';
import { buildCells, pointOnRing, TAU } from './ripples-geometry.js';

export const LAYOUT_TRIES = 1500;

/** `sides`: center distances in band widths — [] for one center, [m] for two, [a, b, c] (a largest) for three. */
export interface Layout { centers: Point[]; sides: number[] }

export interface LayoutRequest { frame: Size; w: number; count: number; spacing: number }

const INSET = 0.5;
const MIN_SPACING = 3;
/**
 * A ring ending closer than this (in band widths) inside a border leaves a
 * strip of band too thin to hold a piece.
 */
const BORDER_CLEARANCE = 0.25;
const MEETING_CLEARANCE = 0.2;

/** Requires frame.width > w and frame.height > w, count in 1..3, spacing an odd integer >= 3. */
export function chooseLayout(req: LayoutRequest, rng: () => number): Layout {
    for (let count = req.count; count > 1; count--) {
        for (let spacing = req.spacing; spacing >= MIN_SPACING; spacing -= 2) {
            const layout = searchLayout({ ...req, count, spacing }, rng);
            if (layout) return layout;
        }
    }
    return searchLayout({ ...req, count: 1 }, rng)
        ?? { centers: [{ x: req.frame.width / 2, y: req.frame.height / 2 }], sides: [] };
}

/** Largest shortfall against the clearances above; a layout passes at <= 0. -1 when there is nothing to check. */
export function layoutPenalty(centers: readonly Point[], w: number, frame: Size): number {
    let worst = -1;
    buildCells(centers, frame).forEach((cell, i) => {
        const center = centers[i];
        cell.forEach((edge, e) => {
            if (edge.kind === 'frame') {
                const d = distanceToEdgeInterior(center, edge.a, edge.b);
                if (d !== undefined && d >= w) worst = Math.max(worst, BORDER_CLEARANCE - fraction(d / w));
            } else if (cell[(e + cell.length - 1) % cell.length].kind === 'seam') {
                const f = fraction(Math.hypot(edge.a.x - center.x, edge.a.y - center.y) / w);
                worst = Math.max(worst, MEETING_CLEARANCE - Math.min(f, 1 - f));
            }
        });
    });
    return worst;
}

function searchLayout(req: LayoutRequest, rng: () => number): Layout | undefined {
    let best: Layout | undefined;
    let bestPenalty = Infinity;
    for (let attempt = 0; attempt < LAYOUT_TRIES; attempt++) {
        const layout = candidate(req, rng);
        if (!layout) continue;
        const penalty = layoutPenalty(layout.centers, req.w, req.frame);
        if (penalty < bestPenalty) {
            best = layout;
            bestPenalty = penalty;
        }
        if (penalty <= 0) break;
    }
    return best;
}

function candidate({ frame, w, count, spacing }: LayoutRequest, rng: () => number): Layout | undefined {
    const margin = INSET * w;
    const inside = (p: Point) =>
        p.x >= margin && p.x <= frame.width - margin && p.y >= margin && p.y <= frame.height - margin;

    const first = {
        x: margin + rng() * (frame.width - 2 * margin),
        y: margin + rng() * (frame.height - 2 * margin),
    };
    if (count === 1) return { centers: [first], sides: [] };

    const theta = rng() * TAU;
    const second = pointOnRing(first, spacing * w, theta);
    if (!inside(second)) return undefined;
    if (count === 2) return { centers: [first, second], sides: [spacing] };

    const oddCount = (spacing - MIN_SPACING) / 2 + 1;
    const pick = () => MIN_SPACING + 2 * Math.min(oddCount - 1, Math.floor(rng() * oddCount));
    const p = pick(), q = pick();
    const b = Math.max(p, q), c = Math.min(p, q);
    const mirrored = rng() < 0.5;
    const widestAngleOver120 = b * b + c * c - spacing * spacing < -b * c;
    if (b + c <= spacing || widestAngleOver120) return undefined;

    const along = (spacing * spacing + b * b - c * c) / (2 * spacing);
    const across = Math.sqrt(Math.max(0, b * b - along * along)) * (mirrored ? -1 : 1);
    const third = {
        x: first.x + w * (along * Math.cos(theta) - across * Math.sin(theta)),
        y: first.y + w * (along * Math.sin(theta) + across * Math.cos(theta)),
    };
    if (!inside(third)) return undefined;
    return { centers: [first, second, third], sides: [spacing, b, c] };
}

function distanceToEdgeInterior(p: Point, a: Point, b: Point): number | undefined {
    const ex = b.x - a.x, ey = b.y - a.y;
    const t = ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1);
    if (t <= 0 || t >= 1) return undefined;
    return Math.hypot(a.x + ex * t - p.x, a.y + ey * t - p.y);
}

function fraction(x: number): number {
    return x - Math.floor(x);
}
