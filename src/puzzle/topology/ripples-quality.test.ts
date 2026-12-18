import { describe, it, expect } from 'vitest';
import type { Point, Size } from '../../model/types.js';
import { PUZZLE_SIZE_OPTIONS } from '../../game/puzzle-sizes.js';
import { createSeededRandom as seeded } from '../seeded-random.js';
import { applyTabs } from './apply-tabs.js';
import { buildDCEL } from './dcel.js';
import { facesToPieceDefinitions } from './faces-to-pieces.js';
import { computeOuterLoopArea } from './generator.js';
import { getTabGenerator } from './generator-registry.js';
import { generateRipples, MAX_RINGS_PER_CENTER } from './ripples-cut-generator.js';
import { preloadTracedTabGenerator } from './traced-tab-loader.js';

const TIMEOUT_MS = 60_000;

const FRAMES = {
    '4:3': { width: 1600, height: 1200 },
    '3:4': { width: 1200, height: 1600 },
    '3:1': { width: 2400, height: 800 },
    '9:20': { width: 900, height: 2000 },
};
const SEEDS = [1, 2, 3, 4];
const MAX_LARGEST = { 1: 4, 2: 7, 3: 10 } as const;

function piecesOf(frame: Size, seed: number, config: object) {
    const result = generateRipples(frame, seeded(seed), config);
    const pieces = facesToPieceDefinitions(buildDCEL({ curves: result.curves }))
        .map(def => ({ def, area: computeOuterLoopArea(def.edges) }));
    return { pieces, result };
}

function areasOf(frame: Size, seed: number, config: object) {
    const { pieces, result } = piecesOf(frame, seed, config);
    return { areas: pieces.map(p => p.area).sort((a, b) => a - b), pieceCount: result.pieceCount, result };
}

function median(sorted: readonly number[]): number {
    return sorted[Math.floor(sorted.length / 2)];
}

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

describe.each(PUZZLE_SIZE_OPTIONS.map(o => [o.pieceCount, o.cols, o.rows] as const))(
    'ripples at %i pieces', (pieceCount, cols, rows) => {
        describe.each(Object.entries(FRAMES))('on a %s frame', (_name, frame) => {
            it.each([1, 2, 3] as const)('meets the spec with %i center(s)', (centers) => {
                for (const seed of SEEDS) {
                    const { areas, pieceCount: counted } = areasOf(frame, seed, { cols, rows, centers });
                    const frameArea = frame.width * frame.height;
                    const total = areas.reduce((a, b) => a + b, 0);
                    const med = median(areas);

                    expect(Math.abs(total - frameArea) / frameArea).toBeLessThan(0.005);
                    expect(areas).toHaveLength(counted);
                    expect(Math.abs(counted - pieceCount)).toBeLessThanOrEqual(Math.max(3, 0.1 * pieceCount));
                    expect(areas[0]).toBeGreaterThanOrEqual(0.1 * med);
                    expect(areas.filter(a => a < 0.25 * med).length).toBeLessThanOrEqual(2);
                    expect(areas[areas.length - 1]).toBeLessThanOrEqual(MAX_LARGEST[centers] * med);
                }
            }, TIMEOUT_MS);
        });
    },
);

describe('ripples at the ends of each control', () => {
    it.each([
        { spacing: 3 }, { spacing: 15 }, { proportion: 1 }, { proportion: 3 }, { seam: 0.5 }, { seam: 2.5 },
        { spacing: 3, proportion: 3, seam: 2.5 }, { spacing: 15, proportion: 1, seam: 0.5 },
    ])('stays a correct puzzle with %j', (controls) => {
        const frame = FRAMES['4:3'];
        const frameArea = frame.width * frame.height;
        for (const centers of [1, 2, 3]) {
            for (const seed of [1, 2]) {
                const { areas, pieceCount: counted } = areasOf(frame, seed, { cols: 12, rows: 8, centers, ...controls });
                const total = areas.reduce((a, b) => a + b, 0);
                expect(Math.abs(total - frameArea) / frameArea).toBeLessThan(0.005);
                expect(areas).toHaveLength(counted);
            }
        }
    }, TIMEOUT_MS);
});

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

    it('keeps traced knobs on most arc and radial edges', async () => {
        await preloadTracedTabGenerator();
        const random = seeded(1);
        const { curves } = generateRipples(FRAMES['4:3'], random, { cols: 12, rows: 8, centers: 2 });
        const graph = buildDCEL({ curves });
        let accepted = 0, total = 0;
        applyTabs(graph, getTabGenerator('traced'), random, {
            onCandidate: (_halfEdge, ok) => { total++; if (ok) accepted++; },
        });
        expect(total).toBeGreaterThan(100);
        expect(accepted / total).toBeGreaterThanOrEqual(0.85);
    }, TIMEOUT_MS);
});
