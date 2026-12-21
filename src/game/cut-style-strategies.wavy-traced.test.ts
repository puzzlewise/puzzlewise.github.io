import { describe, it, expect, vi, beforeAll } from 'vitest';

vi.mock('../puzzle/composable-generator.js', async (importActual) => {
    const actual = await importActual<typeof import('../puzzle/composable-generator.js')>();
    return { ...actual, generateComposablePuzzle: vi.fn(actual.generateComposablePuzzle) };
});

import { generateComposablePuzzle } from '../puzzle/composable-generator.js';
import { getCutStyleStrategy } from './cut-style-strategies.js';
import { registerTabGenerator } from '../puzzle/topology/generator-registry.js';
import { tracedTabGenerator } from '../puzzle/topology/traced-tab-generator.js';
import { buildShape } from '../test-helpers/build-shape.js';
import type { Edge } from '../model/types.js';

beforeAll(() => {
    registerTabGenerator(tracedTabGenerator);
});

const grid = { cols: 6, rows: 4 };
const size = { width: 1080, height: 720 };

describe('wavy strategy minPieceArea', () => {
    it.each([false, true])(
        'is a quarter of the area per requested cell when borderless is %s because share links regenerate with that threshold',
        (borderless) => {
            vi.mocked(generateComposablePuzzle).mockClear();
            getCutStyleStrategy('wavy').generatePieces(grid, size, 12345, {
                wavyConfig: { borderless },
            });
            const config = vi.mocked(generateComposablePuzzle).mock.calls[0]?.[4];
            expect(config?.minPieceArea).toBe((size.width * size.height) / (grid.cols * grid.rows) / 4);
        },
    );
});

describe('wavy strategy tab generator selection', () => {
    it('uses classic tabs when no traceSetVersion is set (legacy reproduction)', () => {
        vi.mocked(generateComposablePuzzle).mockClear();
        getCutStyleStrategy('wavy').generatePieces(grid, size, 12345, {});
        expect(generateComposablePuzzle).toHaveBeenCalledWith(
            grid.cols, grid.rows, size, 12345,
            expect.objectContaining({ tabGenerator: 'classic', tabConfig: {} }),
        );
    });

    it('uses traced tabs with the requested version when traceSetVersion is set', () => {
        vi.mocked(generateComposablePuzzle).mockClear();
        getCutStyleStrategy('wavy').generatePieces(grid, size, 12345, {
            wavyConfig: { traceSetVersion: 1 },
        });
        expect(generateComposablePuzzle).toHaveBeenCalledWith(
            grid.cols, grid.rows, size, 12345,
            expect.objectContaining({ tabGenerator: 'traced', tabConfig: { traceSetVersion: 1 } }),
        );
    });

    it('traced wavy is deterministic and differs from classic wavy for the same seed', () => {
        const s = getCutStyleStrategy('wavy');
        const tracedA = s.generatePieces(grid, size, 999, { wavyConfig: { traceSetVersion: 1 } });
        const tracedB = s.generatePieces(grid, size, 999, { wavyConfig: { traceSetVersion: 1 } });
        const classic = s.generatePieces(grid, size, 999, {});
        const shapes = (p: { pieces: { edges: Edge[] }[] }) => p.pieces.map((x) => buildShape(x.edges));
        expect(shapes(tracedB)).toEqual(shapes(tracedA));
        expect(shapes(tracedA)).not.toEqual(shapes(classic));
    });
});
