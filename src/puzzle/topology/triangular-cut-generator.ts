import type { Size, Point } from '../../model/types.js';
import { Curve } from './curve.js';
import { VERTEX_MERGE_TOLERANCE } from './dcel.js';
import type { BaseCut, BaseCutGenerator } from './plugin-types.js';
import { createSeededRandom } from '../seeded-random.js';

export interface TriangularCutConfig {
    rows: number;
    jitter: number;
    smooth: boolean;
}

function seedFromFloat(v: number): number {
    return Math.floor(v * 4294967296);
}

const TARGET_MAX_CURVES = 7500;

export const MAX_ROWS = 16;

export function deriveTriangleColumns(rows: number, frame: Size): number {
    const rowHeight = frame.height / rows;
    const equilateralSide = (2 * rowHeight) / Math.sqrt(3);
    const colBudget = Math.max(1, Math.floor(TARGET_MAX_CURVES / (3 * rows)));
    return Math.min(colBudget, Math.max(1, Math.round(frame.width / equilateralSide)));
}

export function estimateTriangleFaceCount(rows: number, frame: Size): number {
    const r = Math.min(MAX_ROWS, Math.max(1, Math.floor(rows)));
    const cols = deriveTriangleColumns(r, frame);
    return r * (2 * cols + 1);
}

const BORDER_MERGE_MARGIN_PX = VERTEX_MERGE_TOLERANCE;

function clipSegmentToFrame(a: Point, b: Point, w: number, h: number): [Point, Point] | null {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [a.x, w - a.x, a.y, h - a.y];
    for (let i = 0; i < 4; i++) {
        if (p[i] === 0) {
            if (q[i] < 0) return null;
        } else {
            const t = q[i] / p[i];
            if (p[i] < 0) {
                if (t > t1) return null;
                if (t > t0) t0 = t;
            } else {
                if (t < t0) return null;
                if (t < t1) t1 = t;
            }
        }
    }
    return [
        { x: a.x + t0 * dx, y: a.y + t0 * dy },
        { x: a.x + t1 * dx, y: a.y + t1 * dy },
    ];
}

export function catmullRomBezierEdge(
    a: Point,
    b: Point,
    beyondA: Point | undefined,
    beyondB: Point | undefined,
): Curve {
    const cp1 = beyondA
        ? { x: a.x + (b.x - beyondA.x) / 6, y: a.y + (b.y - beyondA.y) / 6 }
        : { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 };
    const cp2 = beyondB
        ? { x: b.x - (beyondB.x - a.x) / 6, y: b.y - (beyondB.y - a.y) / 6 }
        : { x: b.x - (b.x - a.x) / 3, y: b.y - (b.y - a.y) / 3 };
    return new Curve([{ p0: a, cp1, cp2, p3: b }]);
}

export const triangularCutGenerator: BaseCutGenerator = {
    id: 'triangular',

    generate(frame: Size, random: () => number, config: unknown): BaseCut {
        const cfg = (config ?? {}) as Partial<TriangularCutConfig>;
        const rows = Math.min(MAX_ROWS, Math.max(1, Math.floor(cfg.rows ?? 1)));
        const jitter = Math.min(0.5, Math.max(0, cfg.jitter ?? 0.15));
        const smooth = cfg.smooth === true;
        const w = frame.width;
        const h = frame.height;

        const local = createSeededRandom(seedFromFloat(random()));

        const rowHeight = h / rows;
        const cols = deriveTriangleColumns(rows, frame);
        const colStep = w / cols;
        const cell = Math.min(colStep, rowHeight);

        const kMin = -1;
        const kMax = cols + 1;

        const nodes = new Map<string, Point>();
        const inset = cell * jitter + BORDER_MERGE_MARGIN_PX;
        const key = (j: number, k: number) => `${j}:${k}`;
        for (let j = 0; j <= rows; j++) {
            const rowShift = (j % 2 === 0) ? 0 : colStep / 2;
            const y = j * rowHeight;
            for (let k = kMin; k <= kMax; k++) {
                const x = k * colStep + rowShift;
                let px = x;
                let py = y;
                const insideInset = x > inset && x < w - inset && y > inset && y < h - inset;
                if (jitter > 0 && insideInset) {
                    const ang = local() * Math.PI * 2;
                    const mag = local() * jitter * cell;
                    px = x + Math.cos(ang) * mag;
                    py = y + Math.sin(ang) * mag;
                    px = Math.max(x / 2, Math.min((x + w) / 2, px));
                    py = Math.max(y / 2, Math.min((y + h) / 2, py));
                }
                nodes.set(key(j, k), { x: px, y: py });
            }
        }
        const pos = (j: number, k: number): Point => nodes.get(key(j, k))!;

        const maybePos = (j: number, k: number): Point | undefined =>
            smooth ? nodes.get(key(j, k)) : undefined;
        const even = (j: number) => j % 2 === 0;
        const downRightColumnBelow = (j: number, k: number) => even(j) ? k : k + 1;
        const downLeftColumnBelow = (j: number, k: number) => even(j) ? k - 1 : k;
        const downRightLineColumnAbove = (j: number, k: number) => even(j) ? k - 1 : k;
        const downLeftLineColumnAbove = (j: number, k: number) => even(j) ? k : k + 1;

        const curves: Curve[] = [
            Curve.line({ x: 0, y: 0 }, { x: w, y: 0 }),
            Curve.line({ x: w, y: 0 }, { x: w, y: h }),
            Curve.line({ x: w, y: h }, { x: 0, y: h }),
            Curve.line({ x: 0, y: h }, { x: 0, y: 0 }),
        ];

        const inFrame = (p: Point) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h;
        const pushEdge = (
            a: Point,
            b: Point,
            beyondA?: Point,
            beyondB?: Point,
        ): void => {
            if (smooth && inFrame(a) && inFrame(b)) {
                curves.push(catmullRomBezierEdge(a, b, beyondA, beyondB));
                return;
            }
            const clipped = clipSegmentToFrame(a, b, w, h);
            if (!clipped) return;
            const [p2, q2] = clipped;
            if (Math.hypot(q2.x - p2.x, q2.y - p2.y) < 1) return;
            curves.push(Curve.line(p2, q2));
        };

        for (let j = 1; j < rows; j++) {
            for (let k = kMin; k < kMax; k++) {
                pushEdge(pos(j, k), pos(j, k + 1), maybePos(j, k - 1), maybePos(j, k + 2));
            }
        }

        for (let j = 0; j < rows; j++) {
            for (let k = kMin + 1; k < kMax; k++) {
                if (j % 2 === 0) {
                    pushEdge(pos(j, k), pos(j + 1, k),
                        maybePos(j - 1, downRightLineColumnAbove(j, k)), maybePos(j + 2, downRightColumnBelow(j + 1, k)));
                    pushEdge(pos(j, k), pos(j + 1, k - 1),
                        maybePos(j - 1, downLeftLineColumnAbove(j, k)), maybePos(j + 2, downLeftColumnBelow(j + 1, k - 1)));
                } else {
                    pushEdge(pos(j, k), pos(j + 1, k + 1),
                        maybePos(j - 1, downRightLineColumnAbove(j, k)), maybePos(j + 2, downRightColumnBelow(j + 1, k + 1)));
                    pushEdge(pos(j, k), pos(j + 1, k),
                        maybePos(j - 1, downLeftLineColumnAbove(j, k)), maybePos(j + 2, downLeftColumnBelow(j + 1, k)));
                }
            }
        }

        return { curves };
    },
};
