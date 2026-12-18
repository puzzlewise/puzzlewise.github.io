import { describe, it, expect } from 'vitest';
import { areasOf, FRAMES, TIMEOUT_MS } from '../../test-helpers/ripples-quality.js';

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
