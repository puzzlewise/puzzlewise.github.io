import type { Point, Size } from '../../model/types.js';
import { ENDPOINT_ON_CURVE_TOLERANCE } from './dcel.js';
import {
    angleInInterval,
    buildCells,
    pointOnRing,
    rayToCell,
    ringIntervals,
    TAU,
    wrapAngle,
    type Cell,
    type EdgeKind,
    type Interval,
} from './ripples-geometry.js';
import { DEFAULT_TAB_PLACEMENT, minTabEdgeLength } from './tab-generator-helpers.js';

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

export interface RipplesParams { w: number; s: number; seam: number }

/** From ring k of `center` outward along `theta` to `endRadius`: ring k+1, or the frame. */
export interface RadialCut { center: number; k: number; theta: number; endRadius: number; endsOnFrame: boolean }

export function placeCuts(
    centers: readonly Point[], rings: Rings, params: RipplesParams, rng: () => number,
): RadialCut[] {
    const { w, s } = params;
    const cuts: RadialCut[] = [];
    centers.forEach((_, center) => {
        const region = regionView(centers, rings, center, w);
        let previousBand: number[] = [];
        for (let k = 1; k <= region.lastRing; k++) {
            const band: number[] = [];
            const crossBandGap = cutClearance(s) / (k * w);
            const sameBandGap = (MIN_PIECE * s) / ((k + 0.5) * w);
            for (const arc of region.arcsOf(k)) {
                for (const target of stretchTargets(region, k, arc.interval, params, rng)) {
                    const theta = clearOfBand(target, previousBand, crossBandGap, x => region.cutEnd(k, x) !== undefined);
                    if (theta === undefined || band.some(other => Math.abs(angleGap(theta, other)) < sameBandGap)) continue;
                    const end = region.cutEnd(k, theta);
                    if (!end) continue;
                    band.push(theta);
                    cuts.push({ center, k, theta, ...end });
                }
            }
            previousBand = band;
        }
    });
    return cuts;
}

/**
 * Faces of the planar graph the frame, the ring chains and the cuts form:
 * every chain closes one face, and a cut closes another unless it is the
 * first link between two parts that were not yet connected.
 */
export function countPieces(rings: Rings, cuts: readonly RadialCut[]): number {
    const FRAME_SET = -1;
    const parent = new Map<number, number>([[FRAME_SET, FRAME_SET]]);
    const find = (i: number): number => {
        const p = parent.get(i) ?? i;
        if (p === i) return i;
        const root = find(p);
        parent.set(i, root);
        return root;
    };
    const union = (a: number, b: number) => parent.set(find(a), find(b));

    for (const arc of rings.arcs) {
        if (!parent.has(arc.chain)) parent.set(arc.chain, arc.chain);
        if (arc.reachesFrame) union(arc.chain, FRAME_SET);
    }
    const chainAt = (center: number, k: number, theta: number) => rings.arcs.find(arc =>
        arc.center === center && arc.k === k && (arc.interval === 'all' || angleInInterval(theta, arc.interval)))?.chain;

    let pieces = 1 + new Set(rings.arcs.map(arc => arc.chain)).size;
    for (const cut of cuts) {
        const inner = chainAt(cut.center, cut.k, cut.theta);
        const outer = cut.endsOnFrame ? FRAME_SET : chainAt(cut.center, cut.k + 1, cut.theta);
        if (inner === undefined || outer === undefined) continue;
        if (find(inner) === find(outer)) pieces++;
        else union(inner, outer);
    }
    return pieces;
}

export interface RipplesPlan { rings: Rings; cuts: RadialCut[]; pieceCount: number }

export function planRipples(
    centers: readonly Point[], frame: Size, params: RipplesParams, rng: () => number, maxRings: number,
): RipplesPlan {
    const rings = buildRings(centers, frame, params.w, params.w * params.s, maxRings);
    const cuts = placeCuts(centers, rings, params, rng);
    return { rings, cuts, pieceCount: countPieces(rings, cuts) };
}

const SAMPLE_STEP = 0.004;
const JOIN_TOLERANCE_PX = 0.5;
/** A cut ending on ring k+1 needs the ring this far inside the region, or it would meet it at a dividing line. */
const RING_END_MARGIN_PX = ENDPOINT_ON_CURVE_TOLERANCE;
/** In band widths: a cut to the frame is at least MIN long, and at most MAX where ring k+1 also exists there. */
const FRAME_CUT_MIN = 0.35;
const FRAME_CUT_MAX = 0.88;
/** In piece lengths, along the ring: distance a cut keeps from ring kinks, frame crossings and the next band's cuts. */
const CUT_CLEARANCE = 0.25;
/** Px. Just over the shortest edge the tab generators give a knob. */
const KNOB_EDGE_PX = minTabEdgeLength(DEFAULT_TAB_PLACEMENT) + 2;
/** In piece lengths: pieces too short to hold KNOB_EDGE_PX within this share keep the plain clearance. */
const KNOB_CLEARANCE_MAX = 0.4;
/** In normal pieces: how far a cut may move from its even-area position to reach a clear spot. */
const SNAP_REACH = 0.6;
/** In normal pieces (area) or piece lengths (angle): cuts closer than this would leave a sliver. */
const MIN_PIECE = 0.4;
const CUT_JITTER = 0.2;
/** A band split at a dividing line it only grazes gets this share of the seam piece's half on each side. */
const SPLIT_RESERVE = 0.25;

interface CutEnd { endRadius: number; endsOnFrame: boolean }

interface RegionView {
    lastRing: number;
    arcsOf(k: number): RingArc[];
    ray(theta: number): { rho: number; kind: EdgeKind };
    isCapped(k: number, theta: number): boolean;
    cutEnd(k: number, theta: number): CutEnd | undefined;
}

function regionView(centers: readonly Point[], rings: Rings, center: number, w: number): RegionView {
    const cell = rings.cells[center];
    const emitted = new Map<number, RingArc[]>();
    for (const arc of rings.arcs) {
        if (arc.center !== center) continue;
        const list = emitted.get(arc.k);
        if (list) list.push(arc);
        else emitted.set(arc.k, [arc]);
    }
    const omitted = new Map<number, Interval[]>();
    for (const arc of rings.omitted) {
        if (arc.center !== center) continue;
        const list = omitted.get(arc.k);
        if (list) list.push(arc.interval);
        else omitted.set(arc.k, [arc.interval]);
    }
    const contains = (interval: Interval | 'all', theta: number) =>
        interval === 'all' || angleInInterval(theta, interval);
    const isEmitted = (k: number, theta: number) =>
        (emitted.get(k) ?? []).some(arc => contains(arc.interval, theta));

    const view: RegionView = {
        lastRing: Math.max(0, ...emitted.keys()),
        arcsOf: k => emitted.get(k) ?? [],
        ray: theta => rayToCell(centers[center], theta, cell),
        isCapped: (k, theta) => (omitted.get(k) ?? []).some(interval => contains(interval, theta)),
        cutEnd(k, theta) {
            if (!isEmitted(k, theta)) return undefined;
            const { rho, kind } = view.ray(theta);
            const capped = view.isCapped(k + 1, theta);
            const end = cutEndFor(k, w, rho, kind, capped);
            return end && !end.endsOnFrame && !isEmitted(k + 1, theta) ? undefined : end;
        },
    };
    return view;
}

function cutEndFor(k: number, w: number, rho: number, kind: EdgeKind, capped: boolean): CutEnd | undefined {
    if (!capped && rho >= (k + 1) * w + RING_END_MARGIN_PX) return { endRadius: (k + 1) * w, endsOnFrame: false };
    const reachesFrame = kind === 'frame' && rho >= (k + FRAME_CUT_MIN) * w;
    if (reachesFrame && (capped || rho <= (k + FRAME_CUT_MAX) * w)) return { endRadius: rho, endsOnFrame: true };
    return undefined;
}

interface Sample { theta: number; kind: EdgeKind; area: number; ok: boolean; clear: boolean }

type StretchEnd = 'seam' | 'split' | 'frame';

interface SubStretch { indices: number[]; start: StretchEnd; end: StretchEnd }

function stretchTargets(
    region: RegionView, k: number, interval: Interval | 'all', params: RipplesParams, rng: () => number,
): number[] {
    const { w, s, seam } = params;
    const normal = w * s;
    const closed = interval === 'all';
    const [a0, a1] = closed ? [0, TAU] : interval;
    const samples = sampleBand(region, k, a0, a1, w);
    markClear(samples, Math.ceil(cutClearance(s) / ((k + 1) * w) / ((a1 - a0) / samples.length)), closed);

    const zones = blockedZones(samples);
    const seamZones = zones.filter(zone => isSeamZone(samples, zone));
    const everyIndex = samples.map((_, i) => i);

    if (closed && seamZones.length === 0) {
        const total = samples.reduce((sum, sample) => sum + sample.area, 0);
        const count = Math.max(3, Math.round(total / normal));
        const phase = rng();
        const targets = Array.from({ length: count }, (_, m) => {
            const position = m + phase + (rng() - 0.5) * CUT_JITTER;
            return (((position % count) + count) % count) * total / count;
        });
        return snapToClear(samples, everyIndex, targets, normal, true);
    }

    let order = everyIndex;
    let start: StretchEnd, end: StretchEnd, splits: number[];
    if (closed) {
        const first = areaMidpoint(samples, seamZones[0]);
        order = [...everyIndex.slice(first), ...everyIndex.slice(0, first)];
        start = end = 'split';
        splits = seamZones.slice(1).map(zone => areaMidpoint(samples, zone));
    } else {
        const last = samples.length - 1;
        start = samples[0].kind === 'seam' && !samples[0].ok ? 'seam' : 'frame';
        end = samples[last].kind === 'seam' && !samples[last].ok ? 'seam' : 'frame';
        splits = seamZones.filter(([z0, z1]) => z0 > 0 && z1 < last).map(zone => areaMidpoint(samples, zone));
    }

    const seamReserve = 0.5 * seam * normal;
    const reserve = (kind: StretchEnd) =>
        (kind === 'seam' ? seamReserve : kind === 'split' ? SPLIT_RESERVE * seamReserve : 0);

    const thetas: number[] = [];
    for (const sub of splitStretch(order, splits, start, end)) {
        const total = sub.indices.reduce((sum, i) => sum + samples[i].area, 0);
        const atStart = reserve(sub.start);
        const middle = total - atStart - reserve(sub.end);
        const count = Math.round(middle / normal);
        const targets: number[] = [];
        if (count < 1) {
            if (sub.start !== 'frame' && sub.end !== 'frame' && total > 0.8 * normal) targets.push(total / 2);
        } else {
            const from = sub.start === 'frame' ? 1 : 0;
            const to = sub.end === 'frame' ? count - 1 : count;
            for (let m = from; m <= to; m++) {
                const jitter = m === 0 || m === count ? 0 : (rng() - 0.5) * CUT_JITTER;
                targets.push(atStart + (m + jitter) * middle / count);
            }
        }
        thetas.push(...snapToClear(samples, sub.indices, targets, normal, false));
    }
    return thetas;
}

function cutClearance(s: number): number {
    const knobFits = KNOB_EDGE_PX <= KNOB_CLEARANCE_MAX * s;
    return Math.max(CUT_CLEARANCE * s, knobFits ? KNOB_EDGE_PX : 0);
}

function sampleBand(region: RegionView, k: number, a0: number, a1: number, w: number): Sample[] {
    const steps = Math.max(8, Math.ceil((a1 - a0) / SAMPLE_STEP));
    const dTheta = (a1 - a0) / steps;
    const inner = k * w, outer = (k + 1) * w;
    return Array.from({ length: steps }, (_, i) => {
        const theta = a0 + (i + 0.5) * dTheta;
        const { rho, kind } = region.ray(theta);
        const reach = region.isCapped(k + 1, theta) ? rho : Math.min(rho, outer);
        return {
            theta: wrapAngle(theta),
            kind,
            area: Math.max(0, 0.5 * (reach * reach - inner * inner) * dTheta),
            ok: region.cutEnd(k, theta) !== undefined,
            clear: false,
        };
    });
}

function markClear(samples: Sample[], reach: number, closed: boolean): void {
    const count = samples.length;
    const okAt = (i: number): boolean => {
        if (i >= 0 && i < count) return samples[i].ok;
        if (closed) return samples[((i % count) + count) % count].ok;
        return samples[i < 0 ? 0 : count - 1].kind !== 'seam';
    };
    samples.forEach((sample, i) => {
        let clear = sample.ok;
        for (let offset = 1; clear && offset <= reach; offset++) clear = okAt(i - offset) && okAt(i + offset);
        sample.clear = clear;
    });
}

function blockedZones(samples: Sample[]): Array<[number, number]> {
    const zones: Array<[number, number]> = [];
    for (let i = 0; i < samples.length; i++) {
        if (samples[i].ok) continue;
        let last = i;
        while (last + 1 < samples.length && !samples[last + 1].ok) last++;
        zones.push([i, last]);
        i = last;
    }
    return zones;
}

function isSeamZone(samples: Sample[], [z0, z1]: [number, number]): boolean {
    let atSeam = 0;
    for (let i = z0; i <= z1; i++) if (samples[i].kind === 'seam') atSeam++;
    return atSeam * 2 > z1 - z0 + 1;
}

function areaMidpoint(samples: Sample[], [z0, z1]: [number, number]): number {
    let total = 0;
    for (let i = z0; i <= z1; i++) total += samples[i].area;
    let running = 0;
    for (let i = z0; i <= z1; i++) {
        running += samples[i].area;
        if (running >= total / 2) return i;
    }
    return z1;
}

function splitStretch(order: number[], splits: number[], start: StretchEnd, end: StretchEnd): SubStretch[] {
    const subs: SubStretch[] = [];
    let indices: number[] = [];
    let from = start;
    for (const i of order) {
        indices.push(i);
        if (!splits.includes(i)) continue;
        subs.push({ indices, start: from, end: 'split' });
        indices = [];
        from = 'split';
    }
    subs.push({ indices, start: from, end });
    return subs;
}

function snapToClear(
    samples: Sample[], indices: number[], targets: number[], normal: number, cyclic: boolean,
): number[] {
    const cumulative: number[] = [];
    let total = 0;
    for (const i of indices) {
        cumulative.push(total + samples[i].area / 2);
        total += samples[i].area;
    }

    const picks: number[] = [];
    for (const target of targets) {
        let best = -1;
        let bestDistance = SNAP_REACH * normal;
        indices.forEach((i, position) => {
            const distance = Math.abs(cumulative[position] - target);
            if (samples[i].clear && distance < bestDistance) {
                best = position;
                bestDistance = distance;
            }
        });
        if (best >= 0) picks.push(best);
    }
    picks.sort((p, q) => p - q);

    const kept: number[] = [];
    for (const position of picks) {
        const previous = kept.at(-1);
        if (previous === undefined || cumulative[position] - cumulative[previous] > MIN_PIECE * normal) kept.push(position);
    }
    if (cyclic && kept.length > 1) {
        const wrapGap = total - cumulative[kept[kept.length - 1]] + cumulative[kept[0]];
        if (wrapGap < MIN_PIECE * normal) kept.pop();
    }
    return kept.map(position => samples[indices[position]].theta);
}

/**
 * Two cut ends closer than `gap` on the ring they share leave an edge too
 * short for a knob, so a cut landing that close to one of the neighboring
 * band's moves to exactly `gap` from it.
 */
function clearOfBand(
    theta: number, neighbors: readonly number[], gap: number, allowed: (theta: number) => boolean,
): number | undefined {
    let nearest: number | undefined;
    for (const other of neighbors) {
        const distance = Math.abs(angleGap(theta, other));
        if (distance < gap && (nearest === undefined || distance < Math.abs(angleGap(theta, nearest)))) nearest = other;
    }
    if (nearest === undefined) return theta;

    const side = angleGap(theta, nearest) < 0 ? -1 : 1;
    for (const direction of [side, -side]) {
        const candidate = wrapAngle(nearest + direction * gap);
        const crowded = neighbors.some(other => other !== nearest && Math.abs(angleGap(candidate, other)) < gap);
        if (!crowded && allowed(candidate)) return candidate;
    }
    return undefined;
}

function angleGap(a: number, b: number): number {
    const d = wrapAngle(a - b);
    return d > Math.PI ? d - TAU : d;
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
