import { beforeAll, describe, expect, test } from 'vitest';
import type { Point } from '../../model/types.js';
import { MIN_SCALE } from '../../interaction/viewport-transform.js';
import { CLIP_HEADER_TEXELS, CLIP_MAX_EXTENT, CLIP_MAX_POINTS, cornerClip, outsideCorner, shiftClipRecord } from './corner-clip.js';
import { clipLimit, cornerReach } from './inner-tails.js';
import { runGeneration } from '../../game/generation-core.js';
import { preloadTracedTabGenerator } from '../../puzzle/topology/traced-tab-loader.js';
import { buildPieceFill, buildPieceStrokes, FLATTEN_TOLERANCE_WORLD, insideEvenOdd } from './piece-mesh.js';
import { OUTLINE_HALF_WIDTH, type StrokeCorner } from './stroke-mesh.js';
import { cornerAlong, dir, straightCorner } from '../../test-helpers/stroke-corners.js';
import { compileGlslFunction } from '../../test-helpers/glsl-eval.js';
import { MAIN_FS } from './shaders.js';

const P: Point = { x: 0, y: 0 };
const rad = (degrees: number): number => (degrees * Math.PI) / 180;

function denseCorner(own: number, neighbor: number, spacing: number, count: number): StrokeCorner {
    const n = dir(neighbor);
    return cornerAlong(own, neighbor, Array.from({ length: count }, (_, i) => ({ x: n.x * spacing * i, y: n.y * spacing * i })));
}

describe('cornerClip', () => {
    test('the tail reach is extent / sin θ plus one extent, and the search limit one extent more', () => {
        expect(cornerReach(2, 3)).toBe(8);
        expect(clipLimit(2, 3)).toBe(10);
    });

    test('CLIP_MAX_EXTENT covers the widest drawn extent', () => {
        expect(CLIP_MAX_EXTENT).toBeGreaterThanOrEqual((OUTLINE_HALF_WIDTH + 0.5) / MIN_SCALE);
    });

    test('no record without a corner, at a right angle, or when the edges coincide', () => {
        expect(cornerClip(P, [1, 0], undefined, 1.5)).toBeNull();
        expect(cornerClip(P, [1, 0], straightCorner(0, 90), 1.5)).toBeNull();
        expect(cornerClip(P, [1, 0], straightCorner(0, 0), 1.5)).toBeNull();
    });

    test('a 40° corner on a straight 40-unit neighbor gives a two-point record', () => {
        const corner = straightCorner(0, 40);
        const clip = cornerClip(P, [1, 0], corner, 1.5)!;
        const s = Math.sin(rad(40));
        const c = Math.cos(rad(40));
        const expected = [
            0, 0, 1 / s, 2,
            c, s, 1, corner.neighborInteriorSide,
            0, 0, 1, 0,
            40 * c, 40 * s, 0, 0,
        ];
        expect(clip.record).toHaveLength(expected.length);
        expected.forEach((value, i) => expect(clip.record[i]).toBeCloseTo(value, 4));
        expect(clip.reach).toBeCloseTo(1.5 / s + 1.5);
    });

    test('points stop after the first one beyond reach + extent', () => {
        expect(cornerClip(P, [1, 0], denseCorner(0, 20, 0.5, 200), 1.5)!.record[3]).toBe(16);
    });

    test('points are capped at CLIP_MAX_POINTS', () => {
        expect(cornerClip(P, [1, 0], denseCorner(0, 20, 0.5, 200), CLIP_MAX_EXTENT)!.record[3]).toBe(CLIP_MAX_POINTS);
    });

    test('shiftClipRecord moves points, not directions', () => {
        const { record } = cornerClip({ x: 3, y: 4 }, [1, 0], straightCorner(0, 40, { x: 3, y: 4 }), 1.5)!;
        const shifted = shiftClipRecord(record, 5, -7);
        const texels = record.length / 4;
        expect(shifted).toHaveLength(record.length);
        for (let t = 0; t < texels; t++) {
            const moved = t === 0 || t >= CLIP_HEADER_TEXELS;
            const expected = [
                record[4 * t] + (moved ? 5 : 0),
                record[4 * t + 1] + (moved ? -7 : 0),
                record[4 * t + 2],
                record[4 * t + 3],
            ];
            expect(Array.from(shifted.subarray(4 * t, 4 * t + 4))).toEqual(Array.from(Float32Array.from(expected)));
        }
        expect(record[0]).toBe(3);
    });

    test('outsideCorner answers the same for shifted records at shifted points', () => {
        const { record } = cornerClip(P, [1, 0], straightCorner(0, 20), CLIP_MAX_EXTENT)!;
        const [dx, dy] = [700.37, -311.11];
        const shifted = shiftClipRecord(record, dx, dy);
        const extent = 1.5;
        let compared = 0;
        for (let x = -6; x <= 12; x += 0.37) {
            for (let y = -6; y <= 8; y += 0.29) {
                const answer = outsideCorner(record, 0, x, y, extent);
                const nearBoundary = [[0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]]
                    .some(([ox, oy]) => outsideCorner(record, 0, x + ox, y + oy, extent) !== answer);
                if (nearBoundary) continue;
                compared++;
                expect(outsideCorner(shifted, 0, x + dx, y + dy, extent), `${x},${y}`).toBe(answer);
            }
        }
        expect(compared).toBeGreaterThanOrEqual(20);
    });
});

describe('outsideCorner', () => {
    const OWN: Point[] = [{ x: 30, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 0.3 }, P];

    function curvedNeighbor(turn: number): Point[] {
        const radius = 8;
        const side = Math.sign(turn);
        const center = { x: -side * radius * Math.sin(rad(20)), y: side * radius * Math.cos(rad(20)) };
        const points: Point[] = [];
        for (let a = 0; a <= Math.abs(turn); a += 2) {
            const heading = rad(20 + side * a);
            points.push({ x: center.x + side * radius * Math.sin(heading), y: center.y - side * radius * Math.cos(heading) });
        }
        const last = points[points.length - 1];
        const tangent = dir(20 + turn);
        points.push({ x: last.x + 40 * tangent.x, y: last.y + 40 * tangent.y });
        return points;
    }

    const straightNeighbor = (): Point[] => [P, { x: 60 * dir(20).x, y: 60 * dir(20).y }];

    function distanceToPath(path: Point[], x: number, y: number): number {
        let best = Infinity;
        for (let i = 0; i + 1 < path.length; i++) {
            const a = path[i];
            const b = path[i + 1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
            best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
        }
        return best;
    }

    const NEIGHBORS: Record<string, () => Point[]> = {
        'straight neighbor': straightNeighbor,
        'neighbor curving away': () => curvedNeighbor(60),
        'neighbor curving into a thin spike': () => curvedNeighbor(-20),
    };

    test.each(Object.keys(NEIGHBORS).flatMap((kind) => [0.25, 1.5, 6, 30].map((extent) => [kind, extent] as const)))(
        'matches the piece for the %s at extent %f', (kind, extent) => {
        const neighborPath = NEIGHBORS[kind]();
        const corner = cornerAlong(0, 20, neighborPath);
        const clip = cornerClip(P, [1, 0], corner, CLIP_MAX_EXTENT)!;
        const far = neighborPath[neighborPath.length - 1];
        const piece = [...OWN, ...neighborPath.slice(1), { x: far.x + 200, y: far.y + 200 }, { x: 230, y: 0 }];
        const reach = extent / Math.sin(rad(20)) + extent;
        let inside = 0;
        let outside = 0;
        for (let i = 0; i + 1 < OWN.length; i++) {
            const a = OWN[i];
            const b = OWN[i + 1];
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            const m = { x: (b.y - a.y) / length, y: -(b.x - a.x) / length };
            const steps = Math.min(2000, Math.ceil(length / (0.1 * extent)));
            const depths = [0.05, 0.2, 0.4, 0.1 * extent, 0.25 * extent, 0.5 * extent, 0.75 * extent, 0.9 * extent].filter((d) => d < extent);
            for (let s = 0; s <= steps; s++) {
                for (const depth of depths) {
                    const x = a.x + ((b.x - a.x) * s) / steps + m.x * depth;
                    const y = a.y + ((b.y - a.y) * s) / steps + m.y * depth;
                    if (Math.hypot(x, y) > reach) continue;
                    if (distanceToPath(neighborPath, x, y) < 0.02) continue;
                    const isInside = insideEvenOdd([piece], x, y);
                    if (isInside) inside++;
                    else outside++;
                    expect(outsideCorner(clip.record, 0, x, y, extent), `${x.toFixed(3)},${y.toFixed(3)}`).toBe(!isInside);
                }
            }
        }
        expect(inside).toBeGreaterThanOrEqual(20);
        expect(outside).toBeGreaterThanOrEqual(20);
    });

    const PARITY_NEIGHBORS: Record<string, () => Point[]> = {
        ...NEIGHBORS,
        'neighbor doubling back on itself': () => [P, { x: 10, y: 3.64 }, { x: 4, y: 1.46 }, { x: 24, y: -2.5 }, { x: 44, y: -6.5 }],
    };
    const mirrored = (path: Point[]): Point[] => path.map(({ x, y }) => ({ x, y: -y }));
    const PARITY_CORNERS: Record<string, () => StrokeCorner> = Object.fromEntries([
        ...Object.entries(PARITY_NEIGHBORS).flatMap(([kind, path]) => [
            [kind, () => cornerAlong(0, 20, path())],
            [`mirrored ${kind}`, () => cornerAlong(0, -20, mirrored(path()))],
        ]),
        ['neighbor bending past square, so no region lies behind the corner', () => cornerAlong(0, 100, curvedNeighbor(80))],
    ]);
    const KIND_EXTENTS = Object.keys(PARITY_CORNERS).flatMap((kind) => [0.25, 1.5, 6, 30].map((extent) => [kind, extent] as const));

    test.each(KIND_EXTENTS)(
        'the fragment shader\'s outsideCorner answers like the CPU twin on a cornerClip record for the %s at extent %f', (kind, extent) => {
        const clip = cornerClip(P, [1, 0], PARITY_CORNERS[kind](), CLIP_MAX_EXTENT)!;
        const offset = 5;
        const texels = new Float32Array(offset * 4 + clip.record.length);
        texels.set(clip.record, offset * 4);
        const shader = compileGlslFunction(MAIN_FS, 'outsideCorner', {
            clipTexel: (texel) => Array.from(texels.subarray((texel as number) * 4, (texel as number) * 4 + 4)),
        });
        const settle = 1e-6 * extent;
        let outside = 0;
        let inside = 0;
        for (let x = -4 * extent; x <= 8 * extent; x += 0.37 * extent) {
            for (let y = -4 * extent; y <= 6 * extent; y += 0.29 * extent) {
                const answer = outsideCorner(texels, offset, x, y, extent);
                const unstable = [[settle, 0], [-settle, 0], [0, settle], [0, -settle]]
                    .some(([dx, dy]) => outsideCorner(texels, offset, x + dx, y + dy, extent) !== answer);
                if (unstable) continue;
                expect(shader(offset, [x, y], extent), `${x},${y}`).toBe(answer);
                if (answer) outside++;
                else inside++;
            }
        }
        expect(outside).toBeGreaterThanOrEqual(20);
        expect(inside).toBeGreaterThanOrEqual(20);
    });
});

describe('corner records of generated puzzles', () => {
    beforeAll(() => preloadTracedTabGenerator());

    test.each(['triangles', 'wavy', 'fractal'] as const)('fit the point cap on a 14 × 12 %s puzzle', (cutStyle) => {
        const { pieces } = runGeneration({
            cutStyle,
            gridSize: { cols: 14, rows: 12 },
            imageSize: { width: 1080, height: 722 },
            seed: 1,
            tabDebug: false,
        });
        let records = 0;
        for (const piece of pieces) {
            for (const stroke of buildPieceStrokes(buildPieceFill(piece, FLATTEN_TOLERANCE_WORLD)).values()) {
                for (const record of [stroke.startClip, stroke.endClip]) {
                    if (!record) continue;
                    records++;
                    expect(record[3]).toBeLessThan(CLIP_MAX_POINTS);
                }
            }
        }
        expect(records).toBeGreaterThan(100);
    }, 60000);
});
