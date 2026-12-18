import { describe, expect, it } from 'vitest';
import type { Size } from '../model/types.js';
import { PUZZLE_SIZE_OPTIONS } from '../game/puzzle-sizes.js';
import { createSeededRandom as seeded } from '../puzzle/seeded-random.js';
import { buildDCEL } from '../puzzle/topology/dcel.js';
import { facesToPieceDefinitions } from '../puzzle/topology/faces-to-pieces.js';
import { computeOuterLoopArea } from '../puzzle/topology/generator.js';
import { generateRipples } from '../puzzle/topology/ripples-cut-generator.js';

export const TIMEOUT_MS = 60_000;

/** 1080 px wide like every image the app delivers: the face builder's tolerances are in pixels. */
export const FRAMES = {
    '4:3': { width: 1080, height: 810 },
    '3:4': { width: 1080, height: 1440 },
    '3:1': { width: 1080, height: 360 },
    '9:20': { width: 1080, height: 2400 },
};
export const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
export const BUNDLED_IMAGE = { width: 1080, height: 722 };

const MAX_LARGEST = { 1: 4, 2: 7, 3: 10 } as const;

/**
 * Called from several test files, each with its own share of the piece
 * counts: vitest runs a file on one worker, and the whole matrix in one file
 * set the length of the CI test step.
 */
export function describeRipplesSizes(includes: (pieceCount: number) => boolean): void {
    describe.each(
        PUZZLE_SIZE_OPTIONS.filter(o => includes(o.pieceCount)).map(o => [o.pieceCount, o.cols, o.rows] as const),
    )('ripples at %i pieces', (pieceCount, cols, rows) => {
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
    });
}

export function areasOf(frame: Size, seed: number, config: object) {
    const { pieces, result } = piecesOf(frame, seed, config);
    return { areas: pieces.map(p => p.area).sort((a, b) => a - b), pieceCount: result.pieceCount, result };
}

export function piecesOf(frame: Size, seed: number, config: object) {
    const result = generateRipples(frame, seeded(seed), config);
    const pieces = facesToPieceDefinitions(buildDCEL({ curves: result.curves }))
        .map(def => ({ def, area: computeOuterLoopArea(def.edges) }));
    return { pieces, result };
}

export function median(sorted: readonly number[]): number {
    return sorted[Math.floor(sorted.length / 2)];
}
