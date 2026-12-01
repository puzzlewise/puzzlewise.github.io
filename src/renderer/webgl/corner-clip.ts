import type { Point } from '../../model/types.js';
import { CLIP_DEPTH_EXTENTS, clipLimit, cornerReach, sharpCorner } from './inner-tails.js';
import type { StrokeCorner } from './stroke-mesh.js';

export const CLIP_HEADER_TEXELS = 2;
export const CLIP_MAX_POINTS = 128;
export const CLIP_TEXTURE_WIDTH = 1024;
/** World units; at least the widest extent the shader draws, (1.5 + 0.5 / DPR) / MIN_SCALE at DPR ≥ 1. */
export const CLIP_MAX_EXTENT = 40;

export const CLIP_SEGMENT_EPSILON = 1e-6;

export interface CornerClip {
    /**
     * Texels of 4 floats: [px, py, invSin, pointCount], [nx, ny, behind, neighborInteriorSide],
     * then [x, y, along, 0] per neighbor point. `along` marks a segment to the next point that
     * runs with the neighbor's chord. The stroke fragment shader reads the same layout.
     */
    record: Float32Array;
    reach: number;
}

export function cornerClip(
    p: Point,
    first: [number, number],
    corner: StrokeCorner | undefined,
    maxExtent: number,
): CornerClip | null {
    const sharp = sharpCorner(p, first, corner);
    if (!sharp || !corner) return null;
    const reach = cornerReach(maxExtent, sharp.invSin);
    const limit = clipLimit(maxExtent, sharp.invSin);
    const path = corner.neighborClipPath;
    const start = path[0];
    const points: Point[] = [];
    for (const q of path) {
        points.push(q);
        if (points.length >= CLIP_MAX_POINTS || Math.hypot(q.x - start.x, q.y - start.y) > limit) break;
    }
    const record = new Float32Array((CLIP_HEADER_TEXELS + points.length) * 4);
    record.set([p.x, p.y, sharp.invSin, points.length, sharp.nx, sharp.ny, sharp.behind ? 1 : 0, corner.neighborInteriorSide]);
    points.forEach((q, j) => {
        const next = points[j + 1];
        const along = next !== undefined && (next.x - q.x) * corner.neighbor.x + (next.y - q.y) * corner.neighbor.y > 0;
        record.set([q.x, q.y, along ? 1 : 0, 0], (CLIP_HEADER_TEXELS + j) * 4);
    });
    return { record, reach };
}

export function shiftClipRecord(record: Float32Array, dx: number, dy: number): Float32Array {
    const shifted = record.slice();
    const shift = (texel: number): void => {
        shifted[4 * texel] = record[4 * texel] + dx;
        shifted[4 * texel + 1] = record[4 * texel + 1] + dy;
    };
    shift(0);
    for (let texel = CLIP_HEADER_TEXELS; texel < record.length / 4; texel++) shift(texel);
    return shifted;
}

/**
 * The CPU twin of the stroke fragment shader's `outsideCorner`: whether (x, y) lies in one of
 * the regions outside the piece that `inner-tails.ts` cuts away, evaluated at `extent`.
 * `record` is a texel offset into `data`.
 */
export function outsideCorner(data: Float32Array, record: number, x: number, y: number, extent: number): boolean {
    const at = (texel: number, component: number): number => data[(record + texel) * 4 + component];
    const px = at(0, 0);
    const py = at(0, 1);
    const count = Math.round(at(0, 3));
    const depth = CLIP_DEPTH_EXTENTS * extent;
    const limit = clipLimit(extent, at(0, 2));
    const interiorSide = at(1, 3);
    if (at(1, 2) > 0.5) {
        const nx = at(1, 0);
        const ny = at(1, 1);
        const along = (x - px) * nx + (y - py) * ny;
        const across = -(x - px) * ny + (y - py) * nx;
        if (along <= 0 && along >= -depth && Math.abs(across) <= depth) return true;
    }
    let previous: { dx: number; dy: number; mx: number; my: number } | null = null;
    for (let j = 0; j + 1 < count; j++) {
        const ax = at(CLIP_HEADER_TEXELS + j, 0);
        const ay = at(CLIP_HEADER_TEXELS + j, 1);
        if (Math.hypot(ax - px, ay - py) > limit) break;
        const bx = at(CLIP_HEADER_TEXELS + j + 1, 0);
        const by = at(CLIP_HEADER_TEXELS + j + 1, 1);
        const length = Math.hypot(bx - ax, by - ay);
        if (length <= CLIP_SEGMENT_EPSILON) continue;
        if (at(CLIP_HEADER_TEXELS + j, 2) < 0.5) {
            previous = null;
            continue;
        }
        const dx = (bx - ax) / length;
        const dy = (by - ay) / length;
        const mx = -interiorSide * dy;
        const my = interiorSide * dx;
        const qx = x - ax;
        const qy = y - ay;
        const along = qx * dx + qy * dy;
        const inward = qx * mx + qy * my;
        if (inward <= 0 && inward >= -depth && along >= 0 && along <= length) return true;
        if (previous && (previous.dx * dy - previous.dy * dx) * interiorSide > 0
            && qx * previous.dx + qy * previous.dy >= 0 && along <= 0
            && qx * previous.mx + qy * previous.my >= -depth && inward >= -depth) return true;
        previous = { dx, dy, mx, my };
    }
    return false;
}
