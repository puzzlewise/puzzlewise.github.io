import { describe, it, expect } from 'vitest';
import { generateFractalPuzzle } from './index.js';
import type { FractalConfig } from './index.js';
import { digest } from '../../test-helpers/digest.js';

interface Case {
    label: string;
    cols: number;
    rows: number;
    width: number;
    height: number;
    seed: number;
    config: FractalConfig;
    digest: string;
}

const cases: Case[] = [
    { label: 'bordered 4x4 seed 7', cols: 4, rows: 4, width: 400, height: 400, seed: 7, config: {}, digest: 'd9e744ee' },
    { label: 'borderless 4x4 seed 7', cols: 4, rows: 4, width: 400, height: 400, seed: 7, config: { borderless: true }, digest: '14126235' },
    { label: 'bordered 6x6 seed 15', cols: 6, rows: 6, width: 600, height: 600, seed: 15, config: {}, digest: '22ee7a49' },
    { label: 'bordered 8x6 seed 7', cols: 8, rows: 6, width: 800, height: 600, seed: 7, config: {}, digest: 'aeaa9a6f' },
    { label: 'borderless 8x6 seed 7', cols: 8, rows: 6, width: 800, height: 600, seed: 7, config: { borderless: true }, digest: '93d76a1a' },
    { label: 'bordered 16x12 seed 1', cols: 16, rows: 12, width: 1600, height: 1200, seed: 1, config: {}, digest: '8ced4a2d' },
    { label: 'borderless 16x12 seed 1', cols: 16, rows: 12, width: 1600, height: 1200, seed: 1, config: { borderless: true }, digest: '387a0efc' },
];

describe('fractal geometry byte-identity', () => {
    for (const c of cases) {
        it(`${c.label} reproduces its recorded geometry because a share link rebuilds the puzzle from its seed`, () => {
            const pieces = generateFractalPuzzle(
                c.cols, c.rows, { width: c.width, height: c.height }, c.seed, c.config,
            );
            expect(digest(JSON.stringify(pieces))).toBe(c.digest);
        });
    }
});
