import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../puzzle/composable-generator.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../puzzle/composable-generator.js')>();
    return { ...actual, generateComposablePuzzle: vi.fn() };
});

import { getCutStyleStrategy, type StrategyContext } from './cut-style-strategies.js';
import { generateComposablePuzzle } from '../puzzle/composable-generator.js';
import type { CutStyle } from './cut-styles.js';
import type { TopologyPuzzle } from '../puzzle/topology/generator.js';

const MISMATCH = { expected: 192, actual: 189, baseCutId: 'sine' };
const FRAME = { width: 1080, height: 720 };

const STYLE_PATHS: Record<CutStyle, { ctx: StrategyContext; topology: boolean }> = {
    classic: { ctx: { classicConfig: { traceSetVersion: 1 } }, topology: true },
    wavy: { ctx: {}, topology: true },
    triangles: { ctx: { trianglesConfig: { traceSetVersion: 1 } }, topology: true },
    composable: { ctx: { composableConfig: { baseCutGenerator: 'sine' } }, topology: true },
    fractal: { ctx: {}, topology: false },
};

const stylesWhere = (topology: boolean): [CutStyle, StrategyContext][] =>
    Object.entries(STYLE_PATHS)
        .filter(([, path]) => path.topology === topology)
        .map(([cutStyle, path]) => [cutStyle as CutStyle, path.ctx]);

const TOPOLOGY_STYLES = stylesWhere(true);
const NON_TOPOLOGY_STYLES = stylesWhere(false);

describe('cut-style strategies forward a piece-count mismatch', () => {
    beforeEach(() => {
        vi.mocked(generateComposablePuzzle).mockClear();
        vi.mocked(generateComposablePuzzle).mockReturnValue({
            pieces: [],
            pieceCountMismatch: MISMATCH,
        } as unknown as TopologyPuzzle);
    });

    it.each(TOPOLOGY_STYLES)('%s', (cutStyle, ctx) => {
        const strategy = getCutStyleStrategy(cutStyle);
        const grid = strategy.scaleGrid({ cols: 16, rows: 12 }, FRAME, ctx);
        const puzzleSize = strategy.inscribePuzzleSize(FRAME, grid, ctx);

        const result = strategy.generatePieces(grid, puzzleSize, 42, ctx);

        expect(result.pieceCountMismatch).toEqual(MISMATCH);
    });

    it.each(NON_TOPOLOGY_STYLES)(
        '%s is genuinely off the composable pipeline, as classified',
        (cutStyle, ctx) => {
            const strategy = getCutStyleStrategy(cutStyle);
            const grid = strategy.scaleGrid({ cols: 3, rows: 2 }, FRAME, ctx);
            const puzzleSize = strategy.inscribePuzzleSize(FRAME, grid, ctx);

            const result = strategy.generatePieces(grid, puzzleSize, 42, ctx);

            expect(generateComposablePuzzle).not.toHaveBeenCalled();
            expect(result.pieceCountMismatch).toBeUndefined();
        },
    );

    it('reports nothing when the generator declares no mismatch', () => {
        vi.mocked(generateComposablePuzzle)
            .mockReturnValue({ pieces: [] } as unknown as TopologyPuzzle);
        const strategy = getCutStyleStrategy('wavy');

        expect(
            strategy.generatePieces({ cols: 4, rows: 3 }, FRAME, 42, {}).pieceCountMismatch,
        ).toBeUndefined();
    });
});
