import { describe, it, expect } from 'vitest';
import { MAX_GRID_DIM, clampGridDim } from './grid-dim.js';
import { PUZZLE_SIZE_OPTIONS } from '../../game/puzzle-sizes.js';

describe('clampGridDim', () => {
    it('leaves an in-range integer untouched', () => {
        expect(clampGridDim(1)).toBe(1);
        expect(clampGridDim(12)).toBe(12);
        expect(clampGridDim(MAX_GRID_DIM)).toBe(MAX_GRID_DIM);
    });

    it('caps anything above the ceiling at MAX_GRID_DIM', () => {
        expect(clampGridDim(MAX_GRID_DIM + 1)).toBe(MAX_GRID_DIM);
        expect(clampGridDim(1e9)).toBe(MAX_GRID_DIM);
        expect(clampGridDim(Infinity)).toBe(1);
    });

    it('raises sub-1 and non-finite values to 1', () => {
        expect(clampGridDim(0)).toBe(1);
        expect(clampGridDim(-5)).toBe(1);
        expect(clampGridDim(NaN)).toBe(1);
        expect(clampGridDim(-Infinity)).toBe(1);
    });

    it('floors fractional dimensions', () => {
        expect(clampGridDim(3.9)).toBe(3);
        expect(clampGridDim(63.99)).toBe(63);
    });

    it.each(PUZZLE_SIZE_OPTIONS.map(option => [option.id, option.cols, option.rows] as const))(
        'leaves the %s-piece dialog grid (%d×%d) unchanged because clamping must be a no-op for legitimate puzzles',
        (_id, cols, rows) => {
            expect(clampGridDim(cols)).toBe(cols);
            expect(clampGridDim(rows)).toBe(rows);
        },
    );

    it('keeps the ceiling generously above the UI grid cap (16×12)', () => {
        expect(MAX_GRID_DIM).toBeGreaterThanOrEqual(16);
    });
});
