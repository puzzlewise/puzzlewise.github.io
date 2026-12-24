import type { Point, Size } from '../../model/types.js';
import { createSeededRandom } from '../seeded-random.js';
import { Curve } from './curve.js';
import type { BaseCutGenerator } from './plugin-types.js';
import { planRipples, type RipplesPlan } from './ripples-bands.js';
import { resolveRipplesConfig } from './ripples-config.js';
import { arcCurve, pointOnRing, TAU } from './ripples-geometry.js';
import { chooseLayout, HAZARD_ALLOWED_PX, layoutHazardPx } from './ripples-layout.js';

export const MAX_TARGET_PIECES = 400;

export const MAX_RINGS_PER_CENTER = 160;

export const MIN_BAND_WIDTH_PX = 8;

export const BAND_WIDTH_FACTORS = [1, 1.03, 0.97, 1.06, 0.94, 1.09, 0.91, 0.88, 0.85, 0.82, 0.79, 0.76];

export interface RipplesResult { curves: Curve[]; pieceCount: number; centers: Point[]; bandWidth: number }

export function generateRipples(frame: Size, random: () => number, config: unknown): RipplesResult {
    const subSeed = seedFromFloat(random());
    const borders = borderCurves(frame);
    const { width, height } = frame;
    if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) {
        return { curves: borders, pieceCount: 1, centers: [], bandWidth: 0 };
    }

    const { cols, rows, centers: count, spacing, proportion, seam } = resolveRipplesConfig(config);
    const target = Math.min(cols * rows, MAX_TARGET_PIECES);
    const baseWidth = Math.sqrt((width * height) / (target * proportion));

    let best: { plan: RipplesPlan; centers: Point[]; w: number; safe: boolean; miss: number } | undefined;
    for (const factor of BAND_WIDTH_FACTORS) {
        const w = Math.max(MIN_BAND_WIDTH_PX, baseWidth * factor);
        if (!(width > w && height > w)) continue;
        const local = createSeededRandom(subSeed);
        const { centers } = chooseLayout({ frame, w, count, spacing }, local);
        const plan = planRipples(centers, frame, { w, s: proportion * w, seam }, local, MAX_RINGS_PER_CENTER);
        const safe = layoutHazardPx(centers, w, frame) <= HAZARD_ALLOWED_PX;
        const miss = Math.abs(plan.pieceCount - target);
        if (!best || (safe && !best.safe) || (safe === best.safe && miss < best.miss)) {
            best = { plan, centers, w, safe, miss };
        }
        if (safe && miss === 0) break;
    }
    if (!best) return { curves: borders, pieceCount: 1, centers: [], bandWidth: 0 };

    return {
        curves: [...borders, ...ringCurves(best.centers, best.plan, best.w), ...cutCurves(best.centers, best.plan, best.w)],
        pieceCount: best.plan.pieceCount,
        centers: best.centers,
        bandWidth: best.w,
    };
}

export const ripplesCutGenerator: BaseCutGenerator = {
    id: 'ripples',
    generate: (frame, random, config) => {
        const { curves, pieceCount } = generateRipples(frame, random, config);
        return { curves, expectedPieceCount: pieceCount };
    },
};

function seedFromFloat(v: number): number {
    return Math.floor(v * 4294967296);
}

function borderCurves({ width, height }: Size): Curve[] {
    return [
        Curve.line({ x: 0, y: 0 }, { x: width, y: 0 }),
        Curve.line({ x: width, y: 0 }, { x: width, y: height }),
        Curve.line({ x: width, y: height }, { x: 0, y: height }),
        Curve.line({ x: 0, y: height }, { x: 0, y: 0 }),
    ];
}

function ringCurves(centers: readonly Point[], plan: RipplesPlan, w: number): Curve[] {
    const curves: Curve[] = [];
    for (const arc of plan.rings.arcs) {
        const center = centers[arc.center];
        const radius = arc.k * w;
        const cutEnds = plan.cuts
            .filter(cut => cut.center === arc.center && (cut.k === arc.k || (cut.k === arc.k - 1 && !cut.endsOnFrame)))
            .map(cut => cut.theta);

        if (arc.interval === 'all') {
            if (cutEnds.length === 0) {
                curves.push(Curve.circle(center, radius));
                continue;
            }
            cutEnds.sort((p, q) => p - q);
            cutEnds.forEach((a0, i) => {
                curves.push(arcCurve(center, radius, a0, i + 1 < cutEnds.length ? cutEnds[i + 1] : cutEnds[0] + TAU));
            });
            continue;
        }

        const [a0, a1] = arc.interval;
        const stops = cutEnds
            .map(theta => (theta >= a0 ? theta : theta + TAU))
            .filter(theta => theta > a0 + 1e-6 && theta < a1 - 1e-6)
            .sort((p, q) => p - q);
        const bounds = [a0, ...stops, a1];
        for (let i = 0; i + 1 < bounds.length; i++) curves.push(arcCurve(center, radius, bounds[i], bounds[i + 1]));
    }
    return curves;
}

function cutCurves(centers: readonly Point[], plan: RipplesPlan, w: number): Curve[] {
    return plan.cuts.map(cut => Curve.line(
        pointOnRing(centers[cut.center], cut.k * w, cut.theta),
        pointOnRing(centers[cut.center], cut.endRadius, cut.theta),
    ));
}
