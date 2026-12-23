import type { Point } from '../../model/types.js';
import type { IndexRange, MeshBuilder, StrokeCorner, StrokeVertex } from './stroke-mesh.js';

export interface InnerTails {
    tail: readonly IndexRange[];
    start: number[];
    end: number[];
    both: number[];
}

export const NO_TAILS: InnerTails = { tail: [], start: [], end: [], both: [] };

const CLIP_EPSILON = 1e-9;
export const CLIP_DEPTH_EXTENTS = 2;
export const CLIP_LIMIT_EXTENTS = 2;

export function clipLimit(extent: number, invSin: number): number {
    return extent * invSin + CLIP_LIMIT_EXTENTS * extent;
}

export function cornerReach(extent: number, invSin: number): number {
    return clipLimit(extent, invSin) - extent;
}

const AREA_EPSILON = 1e-9;
const FIRST_POINT_EPSILON = 1e-6;
const TIP_MIN_COS = Math.cos((89 * Math.PI) / 180);
const MIN_SIN = Math.sin((3 * Math.PI) / 180);

interface ClipVertex extends StrokeVertex {
    index: number;
    onOffset: boolean;
    point?: number;
}

export interface JointFan {
    range: IndexRange;
    interior: boolean;
}

export interface Strip {
    builder: MeshBuilder;
    points: Point[];
    exteriors: Array<[number, number]>;
    segmentPairs: Array<[number, number]>;
    segmentRanges: IndexRange[];
    fans: Map<number, JointFan>;
}

interface ClipStrip extends Strip {
    centerIndices: Map<number, number>;
}

interface HalfPlane {
    extent: number;
    px: number;
    py: number;
    kx: number;
    ky: number;
    hx: number;
    hy: number;
}

interface Cut {
    px: number;
    py: number;
    reach: number;
    regions: HalfPlane[][];
}

interface TailItem {
    range: IndexRange;
    polygons: ClipVertex[][];
    segment?: number;
    inStart: boolean;
    inEnd: boolean;
}

function halfPlane(extent: number, px: number, py: number, hx: number, hy: number): HalfPlane {
    return { extent, px, py, kx: -hy, ky: hx, hx, hy };
}

function flipped(plane: HalfPlane): HalfPlane {
    return { ...plane, hx: -plane.hx, hy: -plane.hy };
}

interface SegmentAxes {
    dx: number;
    dy: number;
    mx: number;
    my: number;
}

function stripOutsideSegment(a: Point, b: Point, { dx, dy, mx, my }: SegmentAxes, depth: number, extent: number): HalfPlane[] {
    return [
        halfPlane(extent, a.x, a.y, -mx, -my),
        halfPlane(extent, a.x - depth * mx, a.y - depth * my, mx, my),
        halfPlane(extent, a.x, a.y, dx, dy),
        halfPlane(extent, b.x, b.y, -dx, -dy),
    ];
}

function wedgeAtInwardTurn(a: Point, previous: SegmentAxes, { dx, dy, mx, my }: SegmentAxes, depth: number, extent: number): HalfPlane[] {
    return [
        halfPlane(extent, a.x, a.y, previous.dx, previous.dy),
        halfPlane(extent, a.x, a.y, -dx, -dy),
        halfPlane(extent, a.x - depth * previous.mx, a.y - depth * previous.my, previous.mx, previous.my),
        halfPlane(extent, a.x - depth * mx, a.y - depth * my, mx, my),
    ];
}

function boxBehindCorner(p: Point, { nx, ny }: SharpCorner, depth: number, extent: number): HalfPlane[] {
    return [
        halfPlane(extent, p.x, p.y, -nx, -ny),
        halfPlane(extent, p.x - depth * nx, p.y - depth * ny, nx, ny),
        halfPlane(extent, p.x - depth * ny, p.y + depth * nx, ny, -nx),
        halfPlane(extent, p.x + depth * ny, p.y - depth * nx, -ny, nx),
    ];
}

function regionsBeyond(
    path: readonly Point[],
    interiorSide: 1 | -1,
    chord: Point,
    limit: number,
    extent: number,
): HalfPlane[][] {
    const regions: HalfPlane[][] = [];
    const depth = CLIP_DEPTH_EXTENTS * extent;
    let previous: SegmentAxes | undefined;
    for (let j = 0; j + 1 < path.length; j++) {
        const a = path[j];
        const b = path[j + 1];
        if (Math.hypot(a.x - path[0].x, a.y - path[0].y) > limit) break;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length <= CLIP_EPSILON) continue;
        const dx = (b.x - a.x) / length;
        const dy = (b.y - a.y) / length;
        const noProgressAlongChord = dx * chord.x + dy * chord.y <= 0;
        if (noProgressAlongChord) {
            previous = undefined;
            continue;
        }
        const segment = { dx, dy, mx: -interiorSide * dy, my: interiorSide * dx };
        regions.push(stripOutsideSegment(a, b, segment, depth, extent));
        if (previous && (previous.dx * dy - previous.dy * dx) * interiorSide > 0) {
            regions.push(wedgeAtInwardTurn(a, previous, segment, depth, extent));
        }
        previous = segment;
    }
    return regions;
}

export interface SharpCorner {
    invSin: number;
    nx: number;
    ny: number;
    behindIsOutside: boolean;
}

export function sharpCorner(p: Point, [fx, fy]: [number, number], corner: StrokeCorner | undefined): SharpCorner | null {
    if (!corner) return null;
    const { own, neighbor, neighborPath } = corner;
    const cosChord = own.x * neighbor.x + own.y * neighbor.y;
    if (1 - cosChord < CLIP_EPSILON) return null;
    const first = neighborPath.find((q) => Math.hypot(q.x - p.x, q.y - p.y) > FIRST_POINT_EPSILON);
    if (!first) return null;
    const firstLength = Math.hypot(first.x - p.x, first.y - p.y);
    const cosFirst = (fx * (first.x - p.x) + fy * (first.y - p.y)) / firstLength;
    const cos = Math.max(cosChord, cosFirst);
    if (cos <= TIP_MIN_COS) return null;
    const nx = (first.x - p.x) / firstLength;
    const ny = (first.y - p.y) / firstLength;
    const ahead = (x: number, y: number): boolean => x * nx + y * ny > 0;
    return {
        invSin: 1 / Math.max(Math.sqrt(1 - Math.min(1, cos * cos)), MIN_SIN),
        nx,
        ny,
        behindIsOutside: cosChord > 0 && ahead(fx, fy) && ahead(own.x, own.y) && ahead(neighbor.x, neighbor.y),
    };
}

export function cornerCut(
    p: Point,
    first: [number, number],
    corner: StrokeCorner | undefined,
    extent: number,
): Cut | null {
    const sharp = sharpCorner(p, first, corner);
    if (!sharp || !corner) return null;
    const reach = cornerReach(extent, sharp.invSin);
    const regions = regionsBeyond(corner.neighborPath, corner.neighborInteriorSide, corner.neighbor, clipLimit(extent, sharp.invSin), extent);
    if (sharp.behindIsOutside) regions.push(boxBehindCorner(p, sharp, CLIP_DEPTH_EXTENTS * extent, extent));
    return { px: p.x, py: p.y, reach, regions };
}

function keptDistance(v: ClipVertex, plane: HalfPlane): number {
    return (v.cx + v.wx * plane.extent - plane.px) * plane.hx + (v.cy + v.wy * plane.extent - plane.py) * plane.hy;
}

function area(polygon: readonly ClipVertex[], extent: number): number {
    let sum = 0;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[j];
        const b = polygon[i];
        sum += (a.cx + a.wx * extent) * (b.cy + b.wy * extent) - (b.cx + b.wx * extent) * (a.cy + a.wy * extent);
    }
    return Math.abs(sum) / 2;
}

function meshVertex(strip: Strip, index: number, onOffset: boolean): ClipVertex {
    return { ...strip.builder.at(index), index, onOffset };
}

function segmentPolygon(strip: Strip, i: number): ClipVertex[] {
    const center = (point: number): ClipVertex => ({
        cx: strip.points[point].x, cy: strip.points[point].y, wx: 0, wy: 0, side: 0, index: -1, onOffset: false, point,
    });
    const [a, b] = strip.segmentPairs[i];
    return [center(i), center(i + 1), meshVertex(strip, b + 1, true), meshVertex(strip, a + 1, true)];
}

function crossing(strip: Strip, a: ClipVertex, b: ClipVertex, plane: HalfPlane, segment?: number): ClipVertex {
    if (segment !== undefined && a.onOffset && b.onOffset) {
        const [ex, ey] = strip.exteriors[segment];
        const along = -(plane.kx * ex + plane.ky * ey);
        if (Math.abs(along) > CLIP_EPSILON) {
            const origin = strip.points[segment];
            const s = -((origin.x - plane.px) * ex + (origin.y - plane.py) * ey) / along;
            return {
                cx: plane.px + s * plane.kx,
                cy: plane.py + s * plane.ky,
                wx: plane.kx / along,
                wy: plane.ky / along,
                side: -1,
                index: -1,
                onOffset: true,
            };
        }
    }
    const fa = keptDistance(a, plane);
    const t = fa / (fa - keptDistance(b, plane));
    const lerp = (p: number, q: number): number => p + (q - p) * t;
    return {
        cx: lerp(a.cx, b.cx),
        cy: lerp(a.cy, b.cy),
        wx: lerp(a.wx, b.wx),
        wy: lerp(a.wy, b.wy),
        side: lerp(a.side, b.side),
        index: -1,
        onOffset: a.onOffset && b.onOffset,
    };
}

function clip(strip: Strip, polygon: ClipVertex[], plane: HalfPlane, segment?: number): ClipVertex[] {
    const kept: ClipVertex[] = [];
    polygon.forEach((a, i) => {
        const b = polygon[(i + 1) % polygon.length];
        const aKept = keptDistance(a, plane) >= -CLIP_EPSILON;
        if (aKept) kept.push(a);
        if (aKept !== keptDistance(b, plane) >= -CLIP_EPSILON) kept.push(crossing(strip, a, b, plane, segment));
    });
    return kept;
}

function overlaps(strip: Strip, polygon: ClipVertex[], region: HalfPlane[], segment?: number): boolean {
    let inside = polygon;
    for (const plane of region) {
        inside = clip(strip, inside, plane, segment);
        if (area(inside, plane.extent) <= AREA_EPSILON) return false;
    }
    return true;
}

function subtract(strip: Strip, polygons: ClipVertex[][], region: HalfPlane[], segment?: number): ClipVertex[][] {
    const out: ClipVertex[][] = [];
    for (const polygon of polygons) {
        if (!overlaps(strip, polygon, region, segment)) {
            out.push(polygon);
            continue;
        }
        let rest = polygon;
        for (const plane of region) {
            const outside = clip(strip, rest, flipped(plane), segment);
            if (area(outside, plane.extent) > AREA_EPSILON) out.push(outside);
            rest = clip(strip, rest, plane, segment);
            if (area(rest, plane.extent) <= AREA_EPSILON) break;
        }
    }
    return out;
}

function tailLength(strip: Strip, cut: Cut | null, extent: number, fromStart: boolean): number {
    if (!cut) return 0;
    const segmentCount = strip.segmentPairs.length;
    const distance = (point: Point): number => Math.hypot(point.x - cut.px, point.y - cut.py);
    let length = 0;
    for (let n = 0; n < segmentCount; n++) {
        const near = strip.points[fromStart ? n : segmentCount - n];
        const far = strip.points[fromStart ? n + 1 : segmentCount - n - 1];
        if (distance(near) > cut.reach) break;
        const segment = fromStart ? n : segmentCount - 1 - n;
        const polygon = segmentPolygon(strip, segment);
        if (cut.regions.some((region) => overlaps(strip, polygon, region, segment))) length = n + 1;
        else if (distance(far) > extent) break;
    }
    return length;
}

function cutTriangles(strip: ClipStrip, item: TailItem, cuts: Cut[]): number[] {
    const triangles: number[] = [];
    for (const polygon of item.polygons) {
        let pieces = [polygon];
        for (const cut of cuts) {
            for (const region of cut.regions) pieces = subtract(strip, pieces, region, item.segment);
        }
        for (const piece of pieces) {
            const indices = piece.map((v) => vertexIndex(strip, v));
            for (let i = 2; i < indices.length; i++) triangles.push(indices[0], indices[i - 1], indices[i]);
        }
    }
    return triangles;
}

function vertexIndex(strip: ClipStrip, v: ClipVertex): number {
    if (v.index >= 0) return v.index;
    if (v.point === undefined) {
        v.index = strip.builder.point(v);
    } else {
        v.index = strip.centerIndices.get(v.point) ?? strip.builder.point(v);
        strip.centerIndices.set(v.point, v.index);
    }
    return v.index;
}

function tailItems(strip: Strip, startLength: number, endLength: number): TailItem[] {
    const segmentCount = strip.segmentPairs.length;
    const items: TailItem[] = [];
    for (let i = 0; i < segmentCount; i++) {
        const inStart = i < startLength;
        const inEnd = i >= segmentCount - endLength;
        if (!inStart && !inEnd) continue;
        items.push({ range: strip.segmentRanges[i], polygons: [segmentPolygon(strip, i)], segment: i, inStart, inEnd });
    }
    for (const [joint, { range, interior }] of strip.fans) {
        const inStart = joint <= startLength;
        const inEnd = joint >= segmentCount - endLength;
        if (!inStart && !inEnd) continue;
        const triangles = interior ? strip.builder.trianglesIn(range) : [];
        const polygons: ClipVertex[][] = [];
        for (let t = 0; t < triangles.length; t += 3) {
            polygons.push(triangles.slice(t, t + 3).map((index) => meshVertex(strip, index, false)));
        }
        items.push({ range, polygons, inStart, inEnd });
    }
    return items;
}

export interface FragmentTails {
    tail: IndexRange[];
    triangles: number[];
}

export function fragmentTails(strip: Strip, startClip: { reach: number } | null, endClip: { reach: number } | null): FragmentTails {
    const startLength = withinReach(strip, startClip, true);
    const endLength = withinReach(strip, endClip, false);
    if (startLength === 0 && endLength === 0) return { tail: [], triangles: [] };
    const tail: IndexRange[] = [];
    const triangles: number[] = [];
    for (const { range } of tailItems(strip, startLength, endLength)) {
        tail.push(range);
        triangles.push(...strip.builder.trianglesIn(range));
    }
    return { tail, triangles };
}

function withinReach(strip: Strip, corner: { reach: number } | null, fromStart: boolean): number {
    if (!corner) return 0;
    const segmentCount = strip.segmentPairs.length;
    const tip = strip.points[fromStart ? 0 : segmentCount];
    let length = 0;
    while (length < segmentCount) {
        const near = strip.points[fromStart ? length : segmentCount - length];
        if (Math.hypot(near.x - tip.x, near.y - tip.y) > corner.reach) break;
        length++;
    }
    return length;
}

export function innerTails(strip: Strip, startCut: Cut | null, endCut: Cut | null, extent: number): InnerTails {
    const startLength = tailLength(strip, startCut, extent, true);
    const endLength = tailLength(strip, endCut, extent, false);
    if (startLength === 0 && endLength === 0) return NO_TAILS;
    const clipStrip: ClipStrip = { ...strip, centerIndices: new Map() };
    const tail: IndexRange[] = [];
    const tails: InnerTails = { tail, start: [], end: [], both: [] };
    for (const item of tailItems(strip, startLength, endLength)) {
        const band = strip.builder.trianglesIn(item.range);
        const atStart = item.inStart ? cutTriangles(clipStrip, item, [startCut!]) : null;
        const atEnd = item.inEnd ? cutTriangles(clipStrip, item, [endCut!]) : null;
        tail.push(item.range);
        tails.start.push(...(atStart ?? band));
        tails.end.push(...(atEnd ?? band));
        if (atStart && atEnd) tails.both.push(...cutTriangles(clipStrip, item, [startCut!, endCut!]));
        else tails.both.push(...(atStart ?? atEnd!));
    }
    if (startLength === 0) tails.start = [];
    if (endLength === 0) tails.end = [];
    if (startLength === 0 || endLength === 0) tails.both = [];
    return tails;
}
