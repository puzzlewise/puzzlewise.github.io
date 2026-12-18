import { describe, it, expect } from 'vitest';
import { areasOf, BUNDLED_IMAGE, TIMEOUT_MS } from '../../test-helpers/ripples-quality.js';

describe('ripples where a ring passes a frame corner or the end of a dividing line', () => {
    it.each([
        [{ width: 720, height: 1080 }, 39598, { cols: 12, rows: 16, centers: 3 }],
        [BUNDLED_IMAGE, 542005208, { cols: 16, rows: 12, centers: 3 }],
        [{ width: 1080, height: 135 }, 387146578, { cols: 12, rows: 8, centers: 3 }],
    ])('loses no piece on %j with seed %i', (frame, seed, config) => {
        const { areas, pieceCount } = areasOf(frame, seed, config);
        expect(areas).toHaveLength(pieceCount);
        expect(areas.reduce((a, b) => a + b, 0) / (frame.width * frame.height)).toBeCloseTo(1, 2);
    }, TIMEOUT_MS);

    it.each([
        [BUNDLED_IMAGE, { cols: 16, rows: 12 }], [{ width: 720, height: 1080 }, { cols: 12, rows: 16 }],
    ])('loses no piece on %j across 40 seeds with three centers', (frame, grid) => {
        for (let seed = 101; seed <= 140; seed++) {
            const { areas, pieceCount } = areasOf(frame, seed, { ...grid, centers: 3 });
            expect(areas, `seed ${seed}`).toHaveLength(pieceCount);
            expect(areas.reduce((a, b) => a + b, 0) / (frame.width * frame.height), `seed ${seed}`).toBeCloseTo(1, 2);
        }
    }, 2 * TIMEOUT_MS);
});
