import type { GeneratedPiece, GridSize, Size } from '../model/types.js';
import { generateProceduralPuzzle } from '../puzzle/procedural-generator.js';
import {
    generateFractalPuzzle,
    fractalGridAspect,
    scaleFractalGrid,
} from '../puzzle/fractal/index.js';
import type { FractalConfig } from '../puzzle/fractal/index.js';
import { generateComposablePuzzle } from '../puzzle/composable-generator.js';
import type { TabDebugSession, TabDebugReport } from '../puzzle/topology/tab-debug.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import type { AutoGroup } from '../puzzle/topology/auto-group.js';
import type { PieceCountMismatch } from '../puzzle/topology/generator.js';
import type { CutStyle } from './cut-styles.js';
import {
    estimateTriangleFaceCount,
    MAX_ROWS as MAX_TRIANGLE_ROWS,
} from '../puzzle/topology/triangular-cut-generator.js';
import { CURRENT_TRACE_SET_VERSION } from '../puzzle/composable/traces/trace-set-version.js';

export interface StrategyContext {
    fractalConfig?: FractalConfig;
    composableConfig?: ComposableConfig;
    wavyConfig?: { borderless?: boolean; traceSetVersion?: number };
    trianglesConfig?: { traceSetVersion?: number };
    classicConfig?: { traceSetVersion?: number };
    tabDebug?: TabDebugSession;
}

export interface StrategyPuzzle {
    pieces: GeneratedPiece[];
    autoGroups?: AutoGroup[];
    tabDebugReport?: TabDebugReport;
    pieceCountMismatch?: PieceCountMismatch;
}

export type StyleConfigKey =
    | 'fractalConfig'
    | 'composableConfig'
    | 'wavyConfig'
    | 'trianglesConfig'
    | 'classicConfig';

export interface CutStyleStrategy {
    scaleGrid(userGrid: GridSize, imageSize: Size, ctx: StrategyContext): GridSize;
    inscribePuzzleSize(
        imageSize: Size,
        generationGrid: GridSize,
        ctx: StrategyContext,
    ): Size;
    generatePieces(
        grid: GridSize,
        puzzleSize: Size,
        seed: number,
        ctx: StrategyContext,
    ): StrategyPuzzle;
    configKey: StyleConfigKey;
}

const classicStrategy: CutStyleStrategy = {
    scaleGrid: (grid) => grid,
    inscribePuzzleSize: (imageSize) => imageSize,
    generatePieces: (grid, puzzleSize, seed, ctx) => {
        const traceSetVersion = ctx.classicConfig?.traceSetVersion;
        if (traceSetVersion === undefined) {
            return {
                pieces: generateProceduralPuzzle(grid.cols, grid.rows, puzzleSize, seed),
            };
        }
        const avgPieceArea =
            (puzzleSize.width * puzzleSize.height) / (grid.cols * grid.rows);
        return generateComposablePuzzle(grid.cols, grid.rows, puzzleSize, seed, {
            baseCutGenerator: 'sine',
            baseCutConfig: {
                cols: grid.cols,
                rows: grid.rows,
                ha: 0.11,
                hf: grid.cols / 3,
                va: 0.11,
                vf: grid.rows / 3,
            },
            tabGenerator: 'traced',
            tabConfig: { traceSetVersion },
            minPieceArea: avgPieceArea / 4,
            borderless: false,
            tabDebug: ctx.tabDebug,
        });
    },
    configKey: 'classicConfig',
};

const composableStrategy: CutStyleStrategy = {
    scaleGrid: (grid) => grid,
    inscribePuzzleSize: (imageSize) => imageSize,
    generatePieces: (grid, puzzleSize, seed, ctx) =>
        generateComposablePuzzle(
            grid.cols,
            grid.rows,
            puzzleSize,
            seed,
            ctx.tabDebug
                ? { ...ctx.composableConfig, tabDebug: ctx.tabDebug }
                : ctx.composableConfig,
        ),
    configKey: 'composableConfig',
};

const fractalStrategy: CutStyleStrategy = {
    scaleGrid: (userGrid, imageSize, ctx) =>
        scaleFractalGrid(
            userGrid.cols * userGrid.rows,
            imageSize.width / imageSize.height,
            ctx.fractalConfig?.borderless === true,
        ),
    inscribePuzzleSize: (imageSize, generationGrid, ctx) => {
        const gridAspect = fractalGridAspect(
            generationGrid.cols,
            generationGrid.rows,
            ctx.fractalConfig?.borderless === true,
        );

        return inscribeToGridAspect(imageSize, gridAspect);
    },
    generatePieces: (grid, puzzleSize, seed, ctx) => ({
        pieces: generateFractalPuzzle(
            grid.cols,
            grid.rows,
            puzzleSize,
            seed,
            ctx.fractalConfig,
        ),
    }),
    configKey: 'fractalConfig',
};

const wavyStrategy: CutStyleStrategy = {
    scaleGrid: (grid) => grid,
    inscribePuzzleSize: (imageSize) => imageSize,
    generatePieces: (grid, puzzleSize, seed, ctx) => {
        const avgPieceArea =
            (puzzleSize.width * puzzleSize.height) /
            (grid.cols * grid.rows);
        const traceSetVersion = ctx.wavyConfig?.traceSetVersion;
        const traced = traceSetVersion !== undefined;
        return generateComposablePuzzle(grid.cols, grid.rows, puzzleSize, seed, {
            baseCutGenerator: 'sine',
            baseCutConfig: {
                cols: grid.cols,
                rows: grid.rows,
                ha: 0.5,
                hf: grid.cols / 2,
                va: 0.5,
                vf: grid.rows / 2,
            },
            tabGenerator: traced ? 'traced' : 'classic',
            tabConfig: traced ? { traceSetVersion } : {},
            minPieceArea: avgPieceArea / 4,
            borderless: ctx.wavyConfig?.borderless ?? false,
            tabDebug: ctx.tabDebug,
        });
    },
    configKey: 'wavyConfig',
};

export function selectTriangleRows(targetPieceCount: number, imageSize: Size): number {
    let best = 1;
    let bestDelta = Infinity;
    for (let rows = 1; rows <= MAX_TRIANGLE_ROWS; rows++) {
        const delta = Math.abs(estimateTriangleFaceCount(rows, imageSize) - targetPieceCount);
        if (delta < bestDelta) {
            best = rows;
            bestDelta = delta;
        }
    }
    return best;
}

const trianglesStrategy: CutStyleStrategy = {
    scaleGrid: (userGrid, imageSize) => ({
        cols: userGrid.cols,
        rows: selectTriangleRows(userGrid.cols * userGrid.rows, imageSize),
    }),
    inscribePuzzleSize: (imageSize) => imageSize,
    generatePieces: (grid, puzzleSize, seed, ctx) =>
        generateComposablePuzzle(grid.cols, grid.rows, puzzleSize, seed, {
            baseCutGenerator: 'triangular',
            baseCutConfig: { jitter: 0.5, smooth: true },
            tabGenerator: 'traced',
            tabConfig: {
                traceSetVersion:
                    ctx.trianglesConfig?.traceSetVersion ?? CURRENT_TRACE_SET_VERSION,
            },
            tabDebug: ctx.tabDebug,
        }),
    configKey: 'trianglesConfig',
};

const STRATEGIES: Record<CutStyle, CutStyleStrategy> = {
    classic: classicStrategy,
    composable: composableStrategy,
    fractal: fractalStrategy,
    wavy: wavyStrategy,
    triangles: trianglesStrategy,
};

export function getCutStyleStrategy(cutStyle: CutStyle): CutStyleStrategy {
    return STRATEGIES[cutStyle];
}

export function configKeyForCutStyle(cutStyle: string | undefined): StyleConfigKey | undefined {
    if (typeof cutStyle === 'string' && Object.prototype.hasOwnProperty.call(STRATEGIES, cutStyle)) {
        return STRATEGIES[cutStyle as CutStyle].configKey;
    }
    return undefined;
}

function inscribeToGridAspect(imageSize: Size, gridAspect: number): Size {
    const imageAspect = imageSize.width / imageSize.height;
    if (gridAspect >= imageAspect) {
        return { width: imageSize.width, height: imageSize.width / gridAspect };
    }

    return { width: imageSize.height * gridAspect, height: imageSize.height };
}
