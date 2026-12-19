import type { GridSize, Piece, Size } from '../model/types.js';
import type { FractalConfig } from '../puzzle/fractal/index.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import type { AutoGroup } from '../puzzle/topology/auto-group.js';
import type { PieceCountMismatch } from '../puzzle/topology/generator.js';
import type { TabDebugReport } from '../puzzle/topology/tab-debug.js';
import { TabDebugSession } from '../puzzle/topology/tab-debug.js';
import { finalizePieceGeometry } from '../model/finalize-geometry.js';
import type { CutStyle } from './cut-styles.js';
import { getCutStyleStrategy } from './cut-style-strategies.js';

export interface GenerationRequest {
    cutStyle: CutStyle;
    gridSize: GridSize;
    imageSize: Size;
    seed: number;
    fractalConfig?: FractalConfig;
    composableConfig?: Omit<ComposableConfig, 'tabDebug'>;
    wavyConfig?: { borderless?: boolean; traceSetVersion?: number };
    trianglesConfig?: { traceSetVersion?: number };
    classicConfig?: { traceSetVersion?: number };
    tabDebug: boolean;
}

export interface GenerationResult {
    pieces: Piece[];
    puzzleSize: Size;
    autoGroups?: AutoGroup[];
    tabDebugReport?: TabDebugReport;
    pieceCountMismatch?: PieceCountMismatch;
}

export function runGeneration(request: GenerationRequest): GenerationResult {
    const strategy = getCutStyleStrategy(request.cutStyle);
    const tabDebug = request.tabDebug ? new TabDebugSession() : undefined;
    const ctx = {
        fractalConfig: request.fractalConfig,
        composableConfig: request.composableConfig,
        wavyConfig: request.wavyConfig,
        trianglesConfig: request.trianglesConfig,
        classicConfig: request.classicConfig,
        tabDebug,
    };

    const generationGrid = strategy.scaleGrid(request.gridSize, request.imageSize, ctx);
    const puzzleSize = strategy.inscribePuzzleSize(request.imageSize, generationGrid, ctx);
    const { pieces: rawPieces, autoGroups, tabDebugReport, pieceCountMismatch } =
        strategy.generatePieces(generationGrid, puzzleSize, request.seed, ctx);

    const pieces = finalizePieceGeometry(rawPieces);

    return { pieces, puzzleSize, autoGroups, tabDebugReport, pieceCountMismatch };
}

export function requestNeedsTracedTabs(request: GenerationRequest): boolean {
    switch (request.cutStyle) {
        case 'triangles':
            return true;
        case 'classic':
            return request.classicConfig?.traceSetVersion !== undefined;
        case 'wavy':
            return request.wavyConfig?.traceSetVersion !== undefined;
        case 'composable':
            return request.composableConfig?.tabGenerator === 'traced';
        case 'fractal':
            return false;
    }
}
