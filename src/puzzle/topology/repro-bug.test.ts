import { describe, it, expect } from 'vitest';
import { generateComposablePuzzle } from '../composable-generator.js';
import { preloadTracedTabGenerator } from './traced-tab-loader.js';

describe('composable: fused-piece regression', () => {
    const TIMEOUT_MS = 15000;

    it('seed=124741785 (low amp / high freq) produces 192 pieces at 1080x720', () => {
        const { pieces, pieceCountMismatch } = generateComposablePuzzle(
            16, 12, { width: 1080, height: 720 }, 124741785,
            {
                baseCutGenerator: 'sine',
                baseCutConfig: { ha: 0.13, hf: 7.1, va: 0.08, vf: 6.9 },
                tabGenerator: 'classic',
                tabConfig: {},
            },
        );
        expect(pieces).toHaveLength(192);
        expect(pieceCountMismatch).toBeUndefined();
    }, TIMEOUT_MS);

    it('seed=3215341677 (high amp) produces 192 pieces at 1080x720', () => {
        const { pieces, pieceCountMismatch } = generateComposablePuzzle(
            16, 12, { width: 1080, height: 720 }, 3215341677,
            {
                baseCutGenerator: 'sine',
                baseCutConfig: { ha: 0.45, hf: 8, va: 0.45, vf: 6 },
                tabGenerator: 'classic',
                tabConfig: {},
            },
        );
        expect(pieces).toHaveLength(192);
        expect(pieceCountMismatch).toBeUndefined();
    }, TIMEOUT_MS);

    it('seed=1534700170 produces 192 Classic pieces at 1080x1440', async () => {
        await preloadTracedTabGenerator();

        const cols = 12, rows = 16;
        const size = { width: 1080, height: 1440 };
        const { pieces, pieceCountMismatch } = generateComposablePuzzle(
            cols, rows, size, 1534700170,
            {
                baseCutGenerator: 'sine',
                baseCutConfig: {
                    cols, rows,
                    ha: 0.11, hf: cols / 3,
                    va: 0.11, vf: rows / 3,
                },
                tabGenerator: 'traced',
                tabConfig: { traceSetVersion: 1 },
                minPieceArea: (size.width * size.height) / (cols * rows) / 4,
                borderless: false,
            },
        );
        expect(pieces).toHaveLength(192);
        expect(pieceCountMismatch).toBeUndefined();
    }, TIMEOUT_MS);
});
