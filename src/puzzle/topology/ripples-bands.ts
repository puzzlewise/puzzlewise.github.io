import type { Point, Size } from '../../model/types.js';
import {
    buildCells,
    pointOnRing,
    rayToCell,
    ringIntervals,
    type Cell,
    type Interval,
} from './ripples-geometry.js';

/**
 * An emitted ring arc. `chain` is shared by arcs that join end to end across
 * dividing lines. `reachesFrame`: at least one end is not joined to another
 * center's arc, so it lies on the frame.
 */
export interface RingArc {
    center: number;
    k: number;
    interval: Interval | 'all';
    chain: number;
    reachesFrame: boolean;
}

export interface OmittedArc { center: number; k: number; interval: Interval }

export interface Rings { cells: Cell[]; arcs: RingArc[]; omitted: OmittedArc[] }

/**
 * A ring that would cut off less than this share of a normal piece between
 * itself and the frame is left out; the area joins the band inside it.
 */
export const CAP_MIN = 0.4;

const SAMPLE_STEP = 0.004;
const JOIN_TOLERANCE_PX = 0.5;

export function buildRings(
    centers: readonly Point[], frame: Size, w: number, normalArea: number, maxRings: number,
): Rings {
    const cells = buildCells(centers, frame);
    const reach = centers.map((c, i) =>
        Math.max(0, ...cells[i].map(e => Math.hypot(e.a.x - c.x, e.a.y - c.y))));
    const rings: Rings = { cells, arcs: [], omitted: [] };
    let nextChain = 0;

    for (let k = 1; k <= maxRings; k++) {
        const radius = k * w;
        if (reach.every(r => radius > r)) break;

        const open: OpenArc[] = [];
        centers.forEach((c, center) => {
            if (radius > reach[center]) return;
            const intervals = ringIntervals(c, radius, cells[center]);
            if (intervals === 'all') {
                rings.arcs.push({ center, k, interval: 'all', chain: nextChain++, reachesFrame: false });
                return;
            }
            for (const interval of intervals) {
                open.push({
                    center,
                    interval,
                    ends: [pointOnRing(c, radius, interval[0]), pointOnRing(c, radius, interval[1])],
                    joined: [false, false],
                    beyond: areaBeyond(c, cells[center], radius, interval),
                });
            }
        });

        for (const group of joinAcrossSeams(open)) {
            const beyond = group.reduce((sum, arc) => sum + arc.beyond, 0);
            if (beyond < CAP_MIN * normalArea) {
                for (const { center, interval } of group) rings.omitted.push({ center, k, interval });
                continue;
            }
            const chain = nextChain++;
            for (const { center, interval, joined } of group) {
                rings.arcs.push({ center, k, interval, chain, reachesFrame: !(joined[0] && joined[1]) });
            }
        }
    }
    return rings;
}

interface OpenArc {
    center: number;
    interval: Interval;
    ends: [Point, Point];
    joined: [boolean, boolean];
    beyond: number;
}

function joinAcrossSeams(arcs: OpenArc[]): OpenArc[][] {
    const parent = arcs.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));

    for (let i = 0; i < arcs.length; i++) {
        for (let j = i + 1; j < arcs.length; j++) {
            if (arcs[i].center === arcs[j].center) continue;
            for (const p of [0, 1] as const) {
                for (const q of [0, 1] as const) {
                    const a = arcs[i].ends[p], b = arcs[j].ends[q];
                    if (Math.hypot(a.x - b.x, a.y - b.y) >= JOIN_TOLERANCE_PX) continue;
                    arcs[i].joined[p] = true;
                    arcs[j].joined[q] = true;
                    parent[find(i)] = find(j);
                }
            }
        }
    }

    const groups = new Map<number, OpenArc[]>();
    arcs.forEach((arc, i) => {
        const root = find(i);
        const group = groups.get(root);
        if (group) group.push(arc);
        else groups.set(root, [arc]);
    });
    return [...groups.values()];
}

function areaBeyond(c: Point, cell: Cell, radius: number, [a0, a1]: Interval): number {
    const steps = Math.max(8, Math.ceil((a1 - a0) / SAMPLE_STEP));
    const dTheta = (a1 - a0) / steps;
    let area = 0;
    for (let i = 0; i < steps; i++) {
        const { rho } = rayToCell(c, a0 + (i + 0.5) * dTheta, cell);
        area += Math.max(0, 0.5 * (rho * rho - radius * radius) * dTheta);
    }
    return area;
}
