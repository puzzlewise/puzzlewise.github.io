import { describe, it, expect } from 'vitest';
import type { Point, Size } from '../../model/types.js';
import {
    areasOf, BUNDLED_IMAGE, FRAMES, median, piecesOf, SEEDS, TIMEOUT_MS,
} from '../../test-helpers/ripples-quality.js';
import { createSeededRandom as seeded } from '../seeded-random.js';
import { applyTabs } from './apply-tabs.js';
import { buildDCEL } from './dcel.js';
import { getTabGenerator } from './generator-registry.js';
import { generateRipples, MAX_RINGS_PER_CENTER } from './ripples-cut-generator.js';
import { preloadTracedTabGenerator } from './traced-tab-loader.js';

describe('ripples edge cases the rules must survive', () => {
    it('still makes a full puzzle when three wide-apart centers cannot fit', () => {
        const { areas, result } = areasOf(FRAMES['9:20'], 1, { cols: 6, rows: 4, centers: 3, spacing: 15 });
        expect(result.centers.length).toBeGreaterThanOrEqual(1);
        expect(Math.abs(areas.length - 24)).toBeLessThanOrEqual(3);
    }, TIMEOUT_MS);

    it('does not reach the ring cap on a real 20:1 panorama at 192 pieces', () => {
        const frame = { width: 1080, height: 54 };
        for (const centers of [1, 2, 3]) {
            const { areas, result } = areasOf(frame, 1, { cols: 16, rows: 12, centers });
            const farthest = Math.max(...result.centers.map(c => Math.max(c.x, frame.width - c.x)));
            expect(farthest / result.bandWidth).toBeLessThan(MAX_RINGS_PER_CENTER);
            expect(areas).toHaveLength(result.pieceCount);
            expect(areas.reduce((a, b) => a + b, 0) / (frame.width * frame.height)).toBeCloseTo(1, 2);
            expect(Math.abs(areas.length - 192)).toBeLessThanOrEqual(19);
        }
    }, TIMEOUT_MS);

    it('makes pieces across a dividing line bigger when the seam size goes up', () => {
        const spanning = (seam: number) => {
            const ratios: number[] = [];
            for (const seed of SEEDS) ratios.push(...spanningRatios(FRAMES['4:3'], seed, { cols: 12, rows: 8, centers: 2, seam }));
            return ratios.reduce((a, b) => a + b, 0) / ratios.length;
        };
        expect(spanning(2.5)).toBeGreaterThan(1.5 * spanning(0.5));
    }, TIMEOUT_MS);

    it.each([
        [96, 12, 8, 1], [96, 12, 8, 2], [96, 12, 8, 3], [192, 16, 12, 1], [192, 16, 12, 2], [192, 16, 12, 3],
    ])('keeps traced knobs on most edges at %i pieces (%i x %i) with %i center(s)', async (_pieces, cols, rows, centers) => {
        await preloadTracedTabGenerator();
        let accepted = 0, total = 0;
        for (const seed of [1, 2, 3]) {
            const random = seeded(seed);
            const { curves } = generateRipples(BUNDLED_IMAGE, random, { cols, rows, centers });
            applyTabs(buildDCEL({ curves }), getTabGenerator('traced'), random, {
                onCandidate: (_halfEdge, ok) => { total++; if (ok) accepted++; },
            });
        }
        expect(total).toBeGreaterThan(300);
        expect(accepted / total).toBeGreaterThanOrEqual(0.85);
    }, TIMEOUT_MS);
});

function spanningRatios(frame: Size, seed: number, config: object): number[] {
    const { pieces, result } = piecesOf(frame, seed, config);
    const [c0, c1] = result.centers;
    const lean = (p: Point) => Math.hypot(p.x - c0.x, p.y - c0.y) - Math.hypot(p.x - c1.x, p.y - c1.y);
    const med = median(pieces.map(p => p.area).sort((a, b) => a - b));
    const spanning = pieces
        .filter(({ def }) => {
            const leans = def.edges
                .flatMap(e => (e.curvePoints?.length ? e.curvePoints : [e.start]))
                .map(local => lean({ x: local.x - def.imageOffset.x, y: local.y - def.imageOffset.y }));
            return leans.some(d => d < -2) && leans.some(d => d > 2);
        })
        .map(p => p.area / med)
        .sort((a, b) => a - b);
    return spanning.slice(0, -1);
}
