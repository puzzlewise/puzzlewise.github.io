import { describe, it, expect, vi, beforeAll } from 'vitest';

vi.mock('../puzzle/composable-generator.js', async (importActual) => {
    const actual = await importActual<typeof import('../puzzle/composable-generator.js')>();
    return { ...actual, generateComposablePuzzle: vi.fn(actual.generateComposablePuzzle) };
});

import { generateComposablePuzzle } from '../puzzle/composable-generator.js';
import { getCutStyleStrategy } from './cut-style-strategies.js';
import { createNewGame } from './init.js';
import { finalizePieceGeometry } from '../model/finalize-geometry.js';
import { generateProceduralPuzzle } from '../puzzle/procedural-generator.js';
import { registerTabGenerator } from '../puzzle/topology/generator-registry.js';
import { tracedTabGenerator } from '../puzzle/topology/traced-tab-generator.js';
import { buildShape } from '../test-helpers/build-shape.js';
import type { Edge } from '../model/types.js';

beforeAll(() => {
    registerTabGenerator(tracedTabGenerator);
});

const grid = { cols: 6, rows: 3 };
const size = { width: 600, height: 300 };

describe('classicStrategy', () => {
    it('uses the sine pipeline with gentle params when classicConfig is set', () => {
        vi.mocked(generateComposablePuzzle).mockClear();
        const strategy = getCutStyleStrategy('classic');
        strategy.generatePieces(grid, size, 123, {
            classicConfig: { traceSetVersion: 1 },
        });
        const avgPieceArea = (size.width * size.height) / (grid.cols * grid.rows);
        expect(generateComposablePuzzle).toHaveBeenCalledWith(
            grid.cols, grid.rows, size, 123,
            expect.objectContaining({
                baseCutGenerator: 'sine',
                baseCutConfig: expect.objectContaining({
                    cols: grid.cols, rows: grid.rows, ha: 0.11, hf: 2, va: 0.11, vf: 1,
                }),
                tabGenerator: 'traced',
                tabConfig: { traceSetVersion: 1 },
                minPieceArea: avgPieceArea / 4,
                borderless: false,
            }),
        );
    });

    it('passes exactly the keys cols, rows, ha, hf, va and vf as the sine config because repro-bug.test.ts hand-copies it and cannot see an added key', () => {
        vi.mocked(generateComposablePuzzle).mockClear();
        getCutStyleStrategy('classic').generatePieces(grid, size, 123, {
            classicConfig: { traceSetVersion: 1 },
        });
        const call = vi.mocked(generateComposablePuzzle).mock.calls[0];
        expect(call?.[4]?.baseCutConfig).toStrictEqual({
            cols: grid.cols, rows: grid.rows, ha: 0.11, hf: 2, va: 0.11, vf: 1,
        });
    });

    it('ignores sine fields smuggled into classicConfig because the sine config is fixed in the strategy and never read from a share link', () => {
        vi.mocked(generateComposablePuzzle).mockClear();
        const strategy = getCutStyleStrategy('classic');
        strategy.generatePieces(grid, size, 123, { classicConfig: { traceSetVersion: 1 } });
        strategy.generatePieces(grid, size, 123, {
            classicConfig: { traceSetVersion: 1, ha: 0.5, hf: 9, va: 0.5, vf: 9, cols: 99, rows: 99 } as { traceSetVersion: number },
        });
        const [clean, crafted] = vi.mocked(generateComposablePuzzle).mock.calls;
        expect(crafted?.[4]).toStrictEqual(clean?.[4]);
    });

    it('falls back to the legacy generator when classicConfig is absent', () => {
        vi.mocked(generateComposablePuzzle).mockClear();
        const strategy = getCutStyleStrategy('classic');
        const result = strategy.generatePieces(grid, size, 7, {});
        expect(generateComposablePuzzle).not.toHaveBeenCalled();
        const legacy = generateProceduralPuzzle(grid.cols, grid.rows, size, 7);
        expect(result.pieces.map((p) => buildShape(p.edges))).toEqual(legacy.map((p) => buildShape(p.edges)));
    });

    it('exposes classicConfig as its configKey', () => {
        expect(getCutStyleStrategy('classic').configKey).toBe('classicConfig');
    });

    it('traced classic is deterministic and differs from legacy classic for the same seed', () => {
        const s = getCutStyleStrategy('classic');
        const tracedA = s.generatePieces(grid, size, 999, { classicConfig: { traceSetVersion: 1 } });
        const tracedB = s.generatePieces(grid, size, 999, { classicConfig: { traceSetVersion: 1 } });
        const legacy = generateProceduralPuzzle(grid.cols, grid.rows, size, 999);
        const shapes = (p: { pieces: { edges: Edge[] }[] }) => p.pieces.map((x) => buildShape(x.edges));
        expect(shapes(tracedB)).toEqual(shapes(tracedA));
        expect(shapes(tracedA)).not.toEqual(legacy.map((x) => buildShape(x.edges)));
    });

    it('createNewGame threads classicConfig into generation and onto the state', () => {
        const viewport = { width: 800, height: 600 };
        const state = createNewGame('img', size, viewport, grid, {
            cutStyle: 'classic',
            classicConfig: { traceSetVersion: 1 },
            seed: 4242,
        });
        expect(state.classicConfig).toEqual({ traceSetVersion: 1 });
        const legacy = generateProceduralPuzzle(grid.cols, grid.rows, size, 4242);
        expect(state.pieces.map((p) => buildShape(p.edges))).not.toEqual(legacy.map((p) => buildShape(p.edges)));
    });

    it('createNewGame without classicConfig produces legacy classic geometry', () => {
        const viewport = { width: 800, height: 600 };
        const state = createNewGame('img', size, viewport, grid, {
            cutStyle: 'classic',
            seed: 4242,
        });
        expect(state.classicConfig).toBeUndefined();
        const legacy = finalizePieceGeometry(generateProceduralPuzzle(grid.cols, grid.rows, size, 4242));
        expect(state.pieces.map((p) => buildShape(p.edges))).toEqual(legacy.map((p) => buildShape(p.edges)));
    });
});
